import { reports } from '@kestrel/core';

export type RawParams = Record<string, string | undefined>;
export const FILTER_KEYS = ['range', 'from', 'to', 'recruiterId', 'jobId', 'companyId', 'source', 'channel'] as const;

/** Turn query-string parameters into a validated report filter. Presets: 7, 30 (default), 90 days, or custom from/to. */
export function parseFilters(sp: RawParams) {
  const range = sp.range ?? '30';
  const now = new Date();
  let from: Date | undefined, to: Date | undefined;
  if (range === 'custom' && sp.from) {
    from = new Date(`${sp.from}T00:00:00Z`);
    to = sp.to ? new Date(`${sp.to}T23:59:59Z`) : now;
  } else {
    const days = ['7', '30', '90', '365'].includes(range) ? Number(range) : 30;
    to = now; from = new Date(now.getTime() - days * 86_400_000);
  }
  const parsed = reports.ReportFilter.safeParse({ from, to, recruiterId: sp.recruiterId, jobId: sp.jobId, companyId: sp.companyId, source: sp.source, channel: sp.channel });
  return { filter: parsed.success ? parsed.data : { from, to }, range };
}

/** Query string carrying the current filters plus overrides. */
export function qs(sp: RawParams, extra: Record<string, string | undefined> = {}) {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (sp[k]) p.set(k, sp[k]!);
  for (const [k, v] of Object.entries(extra)) { if (v === undefined || v === '') p.delete(k); else p.set(k, v); }
  const s = p.toString();
  return s ? `?${s}` : '';
}
