// Deterministic data minimisation before any text leaves the application. Applied first, always; an AI redaction
// pass is never relied on.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w/])(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}(?![\w/])/g;
const URL_RE = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+|\blinkedin\.com\/[^\s)]+/gi;
const POSTCODE_UK = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi;
const ZIP_US = /\b\d{5}(?:-\d{4})\b/g;
const DOB = /\b(?:d\.?o\.?b\.?|date of birth|born(?: on)?)\s*[:\-]?\s*[^\n,;]{4,30}/gi;
const DATE_NUMERIC = /\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](19\d{2}|20\d{2})\b/g;
const STREET = /\b\d{1,5}\s+(?:[A-Z][a-z]+\s){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Crescent|Place|Way|Court|Gardens|Terrace)\b\.?/g;
const NI_NUMBER = /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi;
// Lines that typically carry protected or sensitive personal data in CVs. Removed whole.
const SENSITIVE_LINE = /^\s*(?:age|gender|sex|marital status|nationality|religion|ethnicity|ethnic origin|race|disability|health|pregnan\w*|sexual orientation|political|date of birth|d\.?o\.?b|place of birth|visa status|passport|national insurance|ni number|photo|photograph|dependants|children|next of kin)\b[^\n]*$/gim;

export type RedactionReport = { emails: number; phones: number; urls: number; addresses: number; dates: number; sensitiveLines: number; names: number };

export function redact(text: string, opts: { names?: string[] } = {}): { text: string; report: RedactionReport } {
  const report: RedactionReport = { emails: 0, phones: 0, urls: 0, addresses: 0, dates: 0, sensitiveLines: 0, names: 0 };
  let t = text;
  t = t.replace(SENSITIVE_LINE, () => { report.sensitiveLines++; return '[removed: personal detail]'; });
  t = t.replace(DOB, () => { report.dates++; return '[removed: date of birth]'; });
  t = t.replace(EMAIL, () => { report.emails++; return '[email]'; });
  t = t.replace(URL_RE, () => { report.urls++; return '[link]'; });
  t = t.replace(NI_NUMBER, () => { report.sensitiveLines++; return '[id]'; });
  t = t.replace(STREET, () => { report.addresses++; return '[address]'; });
  t = t.replace(POSTCODE_UK, () => { report.addresses++; return '[postcode]'; });
  t = t.replace(ZIP_US, () => { report.addresses++; return '[postcode]'; });
  t = t.replace(DATE_NUMERIC, () => { report.dates++; return '[date]'; });
  t = t.replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 9 ? (report.phones++, '[phone]') : m));
  for (const n of (opts.names ?? []).filter((x) => x && x.trim().length >= 2)) {
    const parts = [n, ...n.split(/\s+/).filter((p) => p.length >= 3)];
    for (const p of parts.sort((a, b) => b.length - a.length)) {
      const re = new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
      t = t.replace(re, () => { report.names++; return 'CANDIDATE'; });
    }
  }
  return { text: t, report };
}

/** Categories of information sent externally, for the "what will be sent" disclosure. */
export function categoriesFor(kind: string): string[] {
  switch (kind) {
    case 'criteria_extraction': return ['Job description', 'Recruiter notes', 'Hiring manager notes'];
    case 'cv_assessment': return ['Confirmed job criteria', 'Job notes', 'CV text with contact details, addresses, dates of birth and personal-detail lines removed; name replaced with CANDIDATE'];
    case 'call_assessment': return ['Confirmed job criteria', 'Call transcript with speaker roles; contact details removed; name replaced with CANDIDATE', 'CV text (redacted) for comparison'];
    case 'draft': return ['Candidate first name, current title and employer', 'Job title, company, location and sell points', 'Confirmed criteria', 'Selected CV evidence (redacted)', 'Previous outreach on this opportunity'];
    case 'reply_classification': return ['The pasted reply text with contact details removed'];
    default: return [];
  }
}
