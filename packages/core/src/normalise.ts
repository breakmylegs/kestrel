// Deterministic normalisation used for exact duplicate signals and suppression hashes.

export function normaliseEmail(e: string): string {
  const s = e.trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at < 1) return s;
  let local = s.slice(0, at);
  let domain = s.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.split('+')[0]!.replace(/\./g, '');
  else local = local.split('+')[0]!;
  return `${local}@${domain}`;
}

export function isEmail(e: string): boolean {
  return /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/.test(e.trim());
}

/** E.164-ish: digits with a leading +; UK national numbers (0...) become +44. */
export function normalisePhone(p: string, defaultCountry = '44'): string {
  const trimmed = p.trim();
  let digits = trimmed.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = '+' + digits.slice(2);
  if (digits.startsWith('+')) return '+' + digits.slice(1).replace(/\D/g, '');
  if (digits.startsWith('0')) return `+${defaultCountry}${digits.slice(1)}`;
  return `+${digits}`;
}

/** https://www.linkedin.com/in/<slug> canonical form, or null if it is not a LinkedIn profile URL. */
export function canonicalLinkedIn(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try { u = new URL(url.trim().startsWith('http') ? url.trim() : `https://${url.trim()}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^([a-z]{2,3}\.)?(www\.)?/, '');
  if (host !== 'linkedin.com') return null;
  const m = u.pathname.match(/^\/(in|pub)\/([^/?#]+)/i);
  if (!m) return null;
  const slug = decodeURIComponent(m[2]!).toLowerCase().replace(/\/$/, '');
  return `https://www.linkedin.com/in/${slug}`;
}

/** Only https LinkedIn profile URLs are stored as the external link (never fetched server-side). */
export function safeLinkedInUrl(url: string | null | undefined): string | null {
  return canonicalLinkedIn(url);
}

export function normaliseName(n: string): string {
  return n.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normaliseTags(tags: unknown): string[] {
  const list = Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(',') : [];
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean).map((t) => t.slice(0, 40)))].slice(0, 30);
}
