'use client';

/** JSON/form calls to the app's own API with the session's CSRF token. Errors carry the server's plain message. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public detail?: unknown) { super(message); }
}

function csrf() {
  return (typeof document !== 'undefined' && document.querySelector('meta[name="csrf-token"]')?.getAttribute('content')) || '';
}

export async function api<T = unknown>(url: string, opts: { method?: string; json?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = { 'x-csrf-token': csrf() };
  let body: BodyInit | undefined;
  if (opts.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.json); }
  if (opts.form) body = opts.form;
  const res = await fetch(url, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const d = data as { message?: string; detail?: unknown };
    throw new ApiError(res.status, d?.message ?? `Request failed (${res.status}). Nothing was changed.`, d?.detail);
  }
  return data as T;
}
