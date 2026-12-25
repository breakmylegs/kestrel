import { mkdir, writeFile, readFile, rm, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq, and, desc, sql } from 'drizzle-orm';
import { schema, type Db, type DbOrTx, type DocBlock } from '@kestrel/db';
import { config } from '../config';
import { type Actor, requirePerm } from '../permissions';
import { recordActivity, audit, systemActor } from '../audit';
import { NotFoundError, ValidationError, AppError } from '../errors';
import { sha256Hex, newDataKey, unwrapDataKey, encryptWith, decryptWith } from '../crypto';
import { providers } from '../providers';
import { enqueue } from '../queue';
import { logger, scrub } from '../logger';
import { assertCandidateAccess } from './candidates';
import { isEmail, normaliseEmail, normalisePhone } from '../normalise';

export const ALLOWED = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
} as const;
type Ext = keyof typeof ALLOWED;

/** Neutralise a user-supplied filename for display and Content-Disposition. Never used as a storage path. */
export function safeFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? 'document';
  const cleaned = base.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"|?*;‪-‮⁦-⁩]/g, '_').replace(/^\.+/, '').replace(/\s+/g, ' ').trim();
  return (cleaned || 'document').slice(0, 150);
}

function extOf(name: string): string {
  const m = name.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  return m ? m[1]! : '';
}

function zipEntries(buf: Buffer): string[] {
  // Read the central directory of a ZIP (DOCX) without extracting: names only.
  const names: string[] = [];
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) return names;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count && off + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30), commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.subarray(off + 46, off + 46 + nameLen).toString('utf8'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/**
 * Decide whether an upload is acceptable from its bytes, not its claimed type. Rejects executables, archives,
 * macro-enabled Office files, HTML and anything whose content does not match its extension.
 */
export async function inspectUpload(buf: Buffer, filename: string, declaredMime?: string): Promise<{ ext: Ext; mime: string }> {
  const cfg = config();
  if (buf.length === 0) throw new ValidationError('The file is empty.');
  if (buf.length > cfg.UPLOAD_MAX_BYTES) throw new ValidationError(`The file is larger than ${Math.round(cfg.UPLOAD_MAX_BYTES / 1048576)} MB.`);
  const ext = extOf(filename);
  if (['docm', 'dotm', 'xlsm', 'pptm', 'doc', 'xls', 'rtf'].includes(ext)) throw new ValidationError('Macro-enabled and legacy Office files are not accepted. Save the CV as PDF or DOCX.');
  if (['htm', 'html', 'xhtml', 'svg', 'js', 'exe', 'dll', 'bat', 'cmd', 'sh', 'ps1', 'msi', 'zip', 'rar', '7z', 'gz', 'tar', 'jar', 'apk', 'iso'].includes(ext)) {
    throw new ValidationError('That file type is not accepted. Upload a PDF, DOCX or plain text CV.');
  }
  if (!(ext in ALLOWED)) throw new ValidationError('Upload a PDF, DOCX or plain text (.txt) CV.');
  const { fileTypeFromBuffer } = await import('file-type');
  const detected = await fileTypeFromBuffer(buf);
  const head = buf.subarray(0, 2).toString('latin1');
  if (head === 'MZ' || buf.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) throw new ValidationError('Executable files are not accepted.');
  if (ext === 'pdf') {
    if (detected?.mime !== 'application/pdf') throw new ValidationError('This file is not a valid PDF (its content does not match its name).');
  } else if (ext === 'docx') {
    if (!detected || !['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'].includes(detected.mime)) {
      throw new ValidationError('This file is not a valid DOCX document (its content does not match its name).');
    }
    const entries = zipEntries(buf);
    if (!entries.includes('word/document.xml')) throw new ValidationError('Archives are not accepted. This ZIP is not a Word document.');
    if (entries.some((e) => /vbaProject\.bin$|vbaData\.xml$|\.bin$/i.test(e) && /vba/i.test(e))) throw new ValidationError('Macro-enabled documents are not accepted.');
    if (entries.some((e) => /^word\/embeddings\/.*\.(exe|dll|bat|js|vbs|ps1|docm|xlsm)$/i.test(e))) throw new ValidationError('Documents with embedded executables are not accepted.');
  } else if (ext === 'txt') {
    if (detected) throw new ValidationError('This file is not plain text (its content does not match its name).');
    const sample = buf.subarray(0, 8192).toString('utf8');
    if (sample.includes('\u0000')) throw new ValidationError('This file is not plain text.');
    if (/<\s*(html|script|body|iframe|svg|object|embed)\b/i.test(sample)) throw new ValidationError('HTML content is not accepted. Upload the CV as PDF, DOCX or plain text.');
  }
  if (declaredMime && declaredMime !== 'application/octet-stream' && !declaredMime.startsWith(ALLOWED[ext as Ext].split(';')[0]!) && !(ext === 'docx' && declaredMime === 'application/zip')) {
    throw new ValidationError('The file type sent by your browser does not match the file content.');
  }
  return { ext: ext as Ext, mime: ALLOWED[ext as Ext] };
}

function docPath(storageName: string) {
  return join(config().DOCUMENT_DIR, storageName.slice(0, 2), storageName);
}

/** Upload: quarantine, hash, sniff, scan, then encrypt into the protected store. Extraction runs in the worker. */
export async function uploadDocument(db: Db, actor: Actor, candidateId: string, file: { name: string; type?: string; data: Buffer }, docType = 'cv') {
  requirePerm(actor, 'document.upload');
  await assertCandidateAccess(db, actor, candidateId);
  const cfg = config();
  const original = safeFilename(file.name);
  await mkdir(cfg.QUARANTINE_DIR, { recursive: true, mode: 0o700 });
  const qpath = join(cfg.QUARANTINE_DIR, randomUUID());
  await writeFile(qpath, file.data, { mode: 0o600 });
  try {
    const sha = sha256Hex(file.data);
    const { mime } = await inspectUpload(file.data, original, file.type);
    const scanner = providers().scanner;
    let scan = await scanner.scan(file.data);
    if (scan.status === 'skipped' && cfg.CLAMAV_REQUIRED === 'true' && cfg.NODE_ENV === 'production') scan = { status: 'error', detail: 'scanner not configured' };
    if (scan.status === 'infected') {
      await audit(db, actor, 'document.rejected_malware', { targetType: 'candidate', targetId: candidateId, outcome: 'denied', detail: { sha256: sha, signature: scan.detail?.slice(0, 80) } });
      throw new ValidationError('The file was rejected by the malware scanner and was not stored.');
    }
    if (scan.status === 'error') throw new AppError('scan_failed', 'The malware scanner is unavailable, so the file was not stored. Try again shortly.', 503);
    const { key, wrapped } = newDataKey();
    const storageName = `${randomUUID()}.enc`;
    const target = docPath(storageName);
    await mkdir(join(cfg.DOCUMENT_DIR, storageName.slice(0, 2)), { recursive: true, mode: 0o700 });
    await writeFile(target + '.tmp', encryptWith(key, file.data, storageName), { mode: 0o600 });
    await rename(target + '.tmp', target);
    key.fill(0);
    return await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(schema.candidateDocument)
        .where(and(eq(schema.candidateDocument.candidateId, candidateId), eq(schema.candidateDocument.docType, docType), sql`${schema.candidateDocument.supersededById} is null`, eq(schema.candidateDocument.retentionState, 'active')))
        .orderBy(desc(schema.candidateDocument.version)).limit(1);
      const [doc] = await tx.insert(schema.candidateDocument).values({
        workspaceId: actor.workspaceId, candidateId, docType, version: (prev?.version ?? 0) + 1, originalFilename: original, storageName, mimeType: mime,
        sizeBytes: file.data.length, sha256: sha, wrappedKey: wrapped, uploadedBy: actor.userId, scanResult: scan.status, scanDetail: scan.detail?.slice(0, 200) ?? null,
        extractionStatus: 'pending',
      }).returning();
      if (prev) await tx.update(schema.candidateDocument).set({ supersededById: doc!.id }).where(eq(schema.candidateDocument.id, prev.id));
      await enqueue(tx, 'document.process', { documentId: doc!.id, workspaceId: actor.workspaceId });
      await recordActivity(tx, actor, { type: prev ? 'document.replaced' : 'document.uploaded', summary: `${prev ? 'New CV version' : 'CV uploaded'}: ${original} (v${doc!.version})`, candidateId, data: { documentId: doc!.id, sha256: sha } });
      await audit(tx, actor, 'document.upload', { targetType: 'document', targetId: doc!.id, detail: { sha256: sha, size: file.data.length, mime, scan: scan.status } });
      return doc!;
    });
  } finally {
    await rm(qpath, { force: true });
  }
}

export async function readDocumentBytes(doc: schema.DocumentRow): Promise<Buffer> {
  if (!doc.wrappedKey || doc.retentionState !== 'active') throw new NotFoundError('Document');
  const key = unwrapDataKey(doc.wrappedKey);
  try {
    return decryptWith(key, await readFile(docPath(doc.storageName)), doc.storageName);
  } finally { key.fill(0); }
}

export async function getDocumentForActor(db: Db, actor: Actor, documentId: string, purpose: 'view' | 'download' | 'meta') {
  requirePerm(actor, purpose === 'download' ? 'document.download' : 'document.read');
  const [doc] = await db.select().from(schema.candidateDocument).where(and(eq(schema.candidateDocument.id, documentId), eq(schema.candidateDocument.workspaceId, actor.workspaceId)));
  if (!doc) throw new NotFoundError('Document');
  await assertCandidateAccess(db, actor, doc.candidateId);
  if (purpose !== 'meta') await audit(db, actor, `document.${purpose}`, { targetType: 'document', targetId: documentId });
  return doc;
}

export async function listDocuments(db: Db, actor: Actor, candidateId: string) {
  requirePerm(actor, 'document.read');
  await assertCandidateAccess(db, actor, candidateId);
  return db.select({
    id: schema.candidateDocument.id, docType: schema.candidateDocument.docType, version: schema.candidateDocument.version, originalFilename: schema.candidateDocument.originalFilename,
    mimeType: schema.candidateDocument.mimeType, sizeBytes: schema.candidateDocument.sizeBytes, sha256: schema.candidateDocument.sha256, uploadedAt: schema.candidateDocument.uploadedAt,
    scanResult: schema.candidateDocument.scanResult, extractionStatus: schema.candidateDocument.extractionStatus, extractionError: schema.candidateDocument.extractionError,
    supersededById: schema.candidateDocument.supersededById, retentionState: schema.candidateDocument.retentionState, uploadedByName: schema.appUser.displayName,
  }).from(schema.candidateDocument).leftJoin(schema.appUser, eq(schema.appUser.id, schema.candidateDocument.uploadedBy))
    .where(eq(schema.candidateDocument.candidateId, candidateId)).orderBy(desc(schema.candidateDocument.version));
}

export async function latestCv(db: DbOrTx, candidateId: string) {
  const [d] = await db.select().from(schema.candidateDocument)
    .where(and(eq(schema.candidateDocument.candidateId, candidateId), eq(schema.candidateDocument.docType, 'cv'), eq(schema.candidateDocument.retentionState, 'active'), sql`${schema.candidateDocument.supersededById} is null`))
    .orderBy(desc(schema.candidateDocument.version)).limit(1);
  return d ?? null;
}

// ---------------------------------------------------------------- extraction (worker)
function paragraphs(page: number, text: string): DocBlock[] {
  return text.replace(/\r/g, '').split(/\n\s*\n|\n(?=[A-Z•\-–*·▪●]\s?)/).map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t.length > 1)
    .map((t, i) => ({ page, paragraph: i + 1, text: t.slice(0, 4000) }));
}

export async function extractText(buf: Buffer, mime: string): Promise<{ blocks: DocBlock[]; status: 'complete' | 'needs_review' }> {
  let blocks: DocBlock[] = [];
  if (mime === ALLOWED.pdf) {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await pdfText(pdf, { mergePages: false });
    (text as string[]).forEach((t, i) => blocks.push(...paragraphs(i + 1, t)));
  } else if (mime === ALLOWED.docx) {
    const mammoth = await import('mammoth');
    const { value } = await mammoth.extractRawText({ buffer: buf });
    blocks = paragraphs(1, value);
  } else {
    blocks = paragraphs(1, buf.toString('utf8'));
  }
  const chars = blocks.reduce((n, b) => n + b.text.length, 0);
  return { blocks, status: chars < 200 ? 'needs_review' : 'complete' };
}

/** Sanitised HTML rendering of a DOCX: no scripts, styles, links to other origins, images or event handlers. */
export async function docxToSafeHtml(buf: Buffer): Promise<string> {
  const mammoth = await import('mammoth');
  const sanitize = (await import('sanitize-html')).default;
  const { value } = await mammoth.convertToHtml({ buffer: buf }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) });
  return sanitize(value, {
    allowedTags: ['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'u', 'br', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'blockquote'],
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: 'discard',
  });
}

export async function processDocument(db: Db, documentId: string) {
  const [doc] = await db.select().from(schema.candidateDocument).where(eq(schema.candidateDocument.id, documentId));
  if (!doc || doc.retentionState !== 'active') return;
  try {
    const buf = await readDocumentBytes(doc);
    const { blocks, status } = await extractText(buf, doc.mimeType);
    const text = blocks.map((b) => b.text).join('\n\n');
    await db.update(schema.candidateDocument).set({ extractionStatus: status, extractedText: text, pageMap: blocks, extractionError: status === 'needs_review' ? 'Little or no text layer found. Review manually (OCR is not enabled).' : null })
      .where(eq(schema.candidateDocument.id, documentId));
    // Deterministic contact discovery: add an email or phone from the CV only when the candidate has none of that kind.
    const actor = systemActor(doc.workspaceId);
    const existing = await db.select().from(schema.candidateContactPoint).where(eq(schema.candidateContactPoint.candidateId, doc.candidateId));
    const added: string[] = [];
    if (!existing.some((e) => e.kind === 'email')) {
      const m = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      if (m && isEmail(m[0])) { await db.insert(schema.candidateContactPoint).values({ workspaceId: doc.workspaceId, candidateId: doc.candidateId, kind: 'email', label: 'personal', value: m[0], normalised: normaliseEmail(m[0]), isPrimary: true }); added.push('email'); }
    }
    if (!existing.some((e) => e.kind === 'phone')) {
      const m = text.match(/(\+?\d[\d\s().-]{8,}\d)/);
      if (m && m[1]!.replace(/\D/g, '').length >= 10 && m[1]!.replace(/\D/g, '').length <= 15) { await db.insert(schema.candidateContactPoint).values({ workspaceId: doc.workspaceId, candidateId: doc.candidateId, kind: 'phone', label: 'mobile', value: m[1]!.trim(), normalised: normalisePhone(m[1]!), isPrimary: true }); added.push('phone'); }
    }
    await recordActivity(db, actor, { type: 'document.extracted', summary: status === 'complete' ? `Text extracted from ${doc.originalFilename}` : `${doc.originalFilename} needs manual review (no text layer)`, candidateId: doc.candidateId, data: { documentId, blocks: blocks.length, addedContacts: added } });
  } catch (e) {
    logger.warn({ documentId, err: scrub(e) }, 'document extraction failed');
    await db.update(schema.candidateDocument).set({ extractionStatus: 'failed', extractionError: 'Text could not be extracted from this file.' }).where(eq(schema.candidateDocument.id, documentId));
  }
}

/** Crypto-shred: remove the wrapped key and the encrypted file. Older backups still hold both until they age out
 *  under the backup retention policy (documented in DATA_PROTECTION.md). */
export async function destroyDocument(tx: DbOrTx, doc: schema.DocumentRow) {
  await tx.update(schema.candidateDocument).set({ wrappedKey: null, extractedText: null, pageMap: null, retentionState: 'purged' }).where(eq(schema.candidateDocument.id, doc.id));
  await rm(docPath(doc.storageName), { force: true });
}
