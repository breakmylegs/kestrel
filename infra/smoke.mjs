// Candidate smoke checks, run INSIDE a freshly started web container by the home-lab deployer before any traffic
// switches to it: `node infra/smoke.mjs <expected-commit>`. Exit 0 = pass. Uses only the container's own loopback.
const base = 'http://127.0.0.1:3000';
const expected = process.argv[2] ?? '';
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push([name, 'ok']); } catch (e) { results.push([name, `FAIL ${e.message}`]); }
};
const get = (p, init = {}) => fetch(base + p, { redirect: 'manual', signal: AbortSignal.timeout(10_000), ...init });
const must = (c, m) => { if (!c) throw new Error(m); };

await check('live', async () => must((await get('/health/live')).status === 200, 'not 200'));
await check('ready', async () => { const r = await get('/health/ready'); const b = await r.json(); must(r.status === 200, JSON.stringify(b.checks)); });
await check('version', async () => { const b = await (await get('/health/version')).json(); must(!expected || b.commit === expected, `commit ${b.commit} != ${expected}`); });
await check('login page', async () => { const r = await get('/login'); const t = await r.text(); must(r.status === 200, `status ${r.status}`); must(/Welcome back/.test(t), 'login content missing'); must(!/Application error|Internal Server Error/.test(t), 'error page'); });
await check('csp header', async () => { const r = await get('/login'); const csp = r.headers.get('content-security-policy') ?? ''; must(/default-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp), 'CSP missing'); must(r.headers.get('x-content-type-options') === 'nosniff', 'nosniff missing'); });
await check('protected redirect', async () => { const r = await get('/today'); must([303, 307, 308].includes(r.status) && /\/login/.test(r.headers.get('location') ?? ''), `status ${r.status}`); });
await check('identity header ignored', async () => { const r = await get('/today', { headers: { 'remote-user': 'admin', 'x-user-id': '1' } }); must(r.status !== 200, 'spoofed header accepted'); });
await check('webhook rejects GET', async () => { const r = await get('/api/webhooks/krisp/default'); must([404, 405].includes(r.status), `status ${r.status}`); });
await check('webhook rejects unauthenticated POST', async () => { const r = await get('/api/webhooks/krisp/default', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); must([401, 404].includes(r.status), `status ${r.status}`); });
await check('test login disabled', async () => must((await get('/api/auth/test-login?role=workspace_admin')).status === 404, 'test login reachable'));

for (const [n, r] of results) console.log(`${r === 'ok' ? 'PASS' : 'FAIL'}  ${n}${r === 'ok' ? '' : `  ${r}`}`);
process.exit(results.every(([, r]) => r === 'ok') ? 0 : 1);
