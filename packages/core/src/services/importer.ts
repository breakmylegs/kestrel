import { z } from 'zod';
import type { Db } from '@kestrel/db';
import { type Actor, requirePerm } from '../permissions';
import { audit } from '../audit';
import { ValidationError } from '../errors';
import { createCandidate, findDuplicates, isSuppressed } from './candidates';
import { assertJobAccess } from './jobs';

// CSV import with preview and column mapping. The preview never writes; commit re-validates every row.

export const IMPORT_FIELDS = ['fullName', 'preferredName', 'email', 'workEmail', 'phone', 'linkedinUrl', 'currentEmployer', 'currentTitle', 'location', 'source', 'tags', 'generalNotes'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** RFC 4180 parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string, maxRows = 2000): string[][] {
  const out: string[][] = [];
  let row: string[] = [], field = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim())) out.push(row);
      row = [];
      if (out.length > maxRows + 1) throw new ValidationError(`The file has more than ${maxRows} rows. Split it and import in parts.`);
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim())) out.push(row);
  return out;
}

const GUESS: Record<ImportField, RegExp> = {
  fullName: /^(full ?name|name|candidate)$/i, preferredName: /preferred|nickname/i, email: /^(e-?mail|personal e-?mail|email address)$/i, workEmail: /work e-?mail/i,
  phone: /phone|mobile|tel/i, linkedinUrl: /linkedin/i, currentEmployer: /company|employer|organisation|organization/i, currentTitle: /title|role|position/i,
  location: /location|city|town/i, source: /source/i, tags: /tags?|skills/i, generalNotes: /notes?|comments?/i,
};

export function guessMapping(headers: string[]): Record<string, ImportField | ''> {
  const used = new Set<ImportField>();
  const m: Record<string, ImportField | ''> = {};
  for (const h of headers) {
    const f = (IMPORT_FIELDS as readonly ImportField[]).find((k) => !used.has(k) && GUESS[k].test(h.trim()));
    m[h] = f ?? '';
    if (f) used.add(f);
  }
  return m;
}

function toInput(row: string[], headers: string[], mapping: Record<string, ImportField | ''>) {
  const get = (f: ImportField) => { const h = headers.find((x) => mapping[x] === f); return h ? (row[headers.indexOf(h)] ?? '').trim() : ''; };
  return {
    fullName: get('fullName'), preferredName: get('preferredName') || null,
    emails: [get('email') && { value: get('email'), label: 'personal' }, get('workEmail') && { value: get('workEmail'), label: 'work' }].filter(Boolean) as { value: string; label: string }[],
    phones: get('phone') ? [{ value: get('phone'), label: 'mobile' }] : [], linkedinUrl: get('linkedinUrl') || null, currentEmployer: get('currentEmployer') || null,
    currentTitle: get('currentTitle') || null, location: get('location') || null, source: get('source') || 'CSV import', tags: get('tags'), generalNotes: get('generalNotes') || null,
  };
}

export async function previewImport(db: Db, actor: Actor, csv: string, mapping?: Record<string, ImportField | ''>) {
  requirePerm(actor, 'candidate.import');
  const table = parseCsv(csv);
  if (table.length < 2) throw new ValidationError('The file needs a header row and at least one person.');
  const headers = table[0]!.map((h) => h.trim());
  const map = mapping ?? guessMapping(headers);
  const preview = [];
  for (const [i, row] of table.slice(1, 201).entries()) {
    const input = toInput(row, headers, map);
    const issues: string[] = [];
    if (!input.fullName) issues.push('No name');
    const probe = { emails: input.emails.map((e) => e.value), phones: input.phones.map((p) => p.value), linkedinUrl: input.linkedinUrl };
    if (await isSuppressed(db, actor.workspaceId, probe)) issues.push('Previously asked not to be contacted (will be skipped)');
    const dups = input.fullName ? await findDuplicates(db, actor.workspaceId, { ...probe, fullName: input.fullName, currentEmployer: input.currentEmployer }) : [];
    preview.push({ row: i + 2, input, issues, exactDuplicate: dups.find((d) => d.exact) ?? null, possibleDuplicate: dups.find((d) => !d.exact) ?? null });
  }
  return { headers, mapping: map, total: table.length - 1, preview };
}

export const CommitImport = z.object({ csv: z.string().max(5_000_000), mapping: z.record(z.string(), z.string()), jobId: z.string().uuid().optional().nullable(), skipRows: z.array(z.number()).default([]) });

export async function commitImport(db: Db, actor: Actor, input: z.input<typeof CommitImport>) {
  requirePerm(actor, 'candidate.import');
  const v = CommitImport.parse(input);
  if (v.jobId) await assertJobAccess(db, actor, v.jobId);
  const table = parseCsv(v.csv);
  const headers = table[0]!.map((h) => h.trim());
  let created = 0, skipped = 0;
  const errors: { row: number; message: string }[] = [];
  for (const [i, row] of table.slice(1).entries()) {
    const rowNo = i + 2;
    if (v.skipRows.includes(rowNo)) { skipped++; continue; }
    const cand = toInput(row, headers, v.mapping as Record<string, ImportField | ''>);
    try {
      await createCandidate(db, actor, cand, { jobId: v.jobId, source: 'csv' });
      created++;
    } catch (e) {
      skipped++;
      errors.push({ row: rowNo, message: e instanceof Error ? e.message.slice(0, 160) : 'Invalid row' });
    }
  }
  await audit(db, actor, 'candidate.import', { detail: { created, skipped } });
  return { created, skipped, errors: errors.slice(0, 100) };
}
