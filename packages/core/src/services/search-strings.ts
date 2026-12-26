import type { Db } from '@kestrel/db';
import { type Actor } from '../permissions';
import { assertJobAccess, activeCriteria } from './jobs';
import { lintJobText, type LintFinding } from '../lint/criteria';

// Job criteria to search strings the recruiter copies into any search tool by hand (including LinkedIn search). Text
// only: Kestrel never runs a search on another site. Deterministic, with a small editable synonym map.

const SYNONYMS: Record<string, string[]> = {
  kubernetes: ['k8s'], javascript: ['js'], typescript: ['ts'], 'amazon web services': ['aws'], aws: ['amazon web services'],
  'google cloud': ['gcp'], azure: ['microsoft azure'], 'contact centre': ['contact center', 'call centre', 'ccaas'],
  ccaas: ['contact centre as a service', 'amazon connect', 'genesys cloud'], 'enterprise architecture': ['enterprise architect', 'togaf'],
  'product design': ['ux design', 'product designer'], 'design systems': ['design system', 'component library'], 'machine learning': ['ml'],
  'people management': ['line management', 'team lead', 'engineering manager'], payments: ['payment processing', 'card payments', 'open banking'],
  kafka: ['event streaming', 'apache kafka'], python: ['py'], 'stakeholder management': ['stakeholder engagement'],
};
const STOP = new Set(['and', 'or', 'with', 'experience', 'experienced', 'strong', 'proven', 'knowledge', 'of', 'in', 'the', 'a', 'an', 'skills', 'skill', 'ability', 'to', 'good', 'excellent', 'level', 'senior', 'leadership']);

const quote = (t: string) => (/\s/.test(t) ? `"${t}"` : t);

/** Keyword groups for one criterion: the phrase itself plus known synonyms, deduplicated. */
export function termsFor(name: string): string[] {
  const base = name.toLowerCase().replace(/\(.*?\)/g, ' ').split(/[,/;]| or /).map((s) => s.trim()).filter(Boolean);
  const out = new Set<string>();
  for (const b of base) {
    const cleaned = b.split(/\s+/).filter((w) => !STOP.has(w)).join(' ').trim();
    if (cleaned.length >= 2) out.add(cleaned);
    for (const [k, syn] of Object.entries(SYNONYMS)) if (b.includes(k)) { out.add(k); syn.forEach((s) => out.add(s)); }
  }
  return [...out].slice(0, 6);
}

export function buildStrings(title: string, criteria: { name: string; requirement: string }[], exclude: string[] = []) {
  const group = (terms: string[]) => (terms.length > 1 ? `(${terms.map(quote).join(' OR ')})` : quote(terms[0]!));
  const required = criteria.filter((c) => c.requirement === 'required').map((c) => termsFor(c.name)).filter((t) => t.length);
  const preferred = criteria.filter((c) => c.requirement !== 'required').map((c) => termsFor(c.name)).filter((t) => t.length);
  const titleTerms = termsFor(title);
  const not = exclude.length ? ` NOT (${exclude.map(quote).join(' OR ')})` : '';
  const boolean = [titleTerms.length ? group(titleTerms) : null, ...required.map(group)].filter(Boolean).join(' AND ') + not;
  const broad = [titleTerms.length ? group(titleTerms) : null, required.length ? `(${required.map(group).join(' OR ')})` : null].filter(Boolean).join(' AND ') + not;
  // LinkedIn keyword search supports AND, OR, NOT, quotes and parentheses (upper-case operators).
  const linkedin = boolean;
  const preferredString = preferred.length ? preferred.map(group).join(' OR ') : '';
  return { boolean, broad, linkedin, preferred: preferredString };
}

export async function jobSearchStrings(db: Db, actor: Actor, jobId: string): Promise<{ boolean: string; broad: string; linkedin: string; preferred: string; warnings: LintFinding[] }> {
  const job = await assertJobAccess(db, actor, jobId);
  const crit = await activeCriteria(db, jobId);
  const s = buildStrings(job.title, crit.map((c) => ({ name: c.name, requirement: c.requirement })));
  const warnings = lintJobText(`${s.boolean} ${s.preferred}`);
  return { ...s, warnings };
}
