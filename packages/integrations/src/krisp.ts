import { config, type KrispProvider, type KrispMeetingSummary } from '@kestrel/core';

// Krisp Meeting Assistant API client. The base URL is fixed per installation (KRISP_API_BASE, default https://api.krisp.ai)
// and must be https on a krisp.ai host. Paths follow Krisp's meeting API; adjust KRISP_API_* if Krisp versions them.

function base() {
  const u = new URL(config().KRISP_API_BASE);
  if (u.protocol !== 'https:' || !/(^|\.)krisp\.ai$/.test(u.hostname)) throw new Error('KRISP_API_BASE must be an https krisp.ai address');
  return u.origin;
}

async function call(apiKey: string, path: string) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await fetch(`${base()}${path}`, { headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: ctl.signal, redirect: 'error' });
    if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Krisp refused the API key'), { status: res.status });
    if (!res.ok) throw Object.assign(new Error(`Krisp answered ${res.status}`), { status: res.status });
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > 20_000_000) throw new Error('Krisp response too large');
    return await res.json();
  } finally { clearTimeout(t); }
}

export class KrispApiProvider implements KrispProvider {
  async testKey(apiKey: string) {
    try { await call(apiKey, '/v1/meetings?limit=1'); return { ok: true }; } catch (e) { return { ok: false, detail: (e as Error).message.slice(0, 80) }; }
  }
  async listRecentMeetings(apiKey: string, sinceIso: string): Promise<KrispMeetingSummary[]> {
    const body = await call(apiKey, `/v1/meetings?since=${encodeURIComponent(sinceIso)}&limit=50`) as { data?: unknown[]; meetings?: unknown[]; items?: unknown[] };
    const list = (body.data ?? body.meetings ?? body.items ?? []) as { id?: string | number; title?: string; start_time?: string }[];
    return list.filter((m) => m.id !== undefined).map((m) => ({ id: String(m.id), title: m.title, startedAt: m.start_time }));
  }
  async getMeeting(apiKey: string, id: string) {
    const body = await call(apiKey, `/v1/meetings/${encodeURIComponent(id)}?include=transcript,notes,action_items`) as { data?: unknown };
    return body.data ?? body;
  }
}
