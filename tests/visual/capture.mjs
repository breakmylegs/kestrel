// Visual verification: captures the main screens at the visual pack's desktop, tablet and phone sizes against a local
// dev server with synthetic seed data (./scripts/dev.sh). Run from the laptop only, never on the home lab:
//   node tests/visual/capture.mjs [baseUrl]   -> tests/visual/out/*.png
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:3100';
const out = new URL('./out/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(out, { recursive: true });
const sizes = { desktop: { width: 1440, height: 1024 }, tablet: { width: 1024, height: 1366 }, phone: { width: 390, height: 844 } };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: sizes.desktop, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(`${base}/api/auth/test-login?role=recruiter`);
const job = await page.evaluate(async () => (await (await fetch('/jobs')).text()).match(/href="\/jobs\/([0-9a-f-]{36})"/)?.[1]);
const cand = await page.evaluate(async () => (await (await fetch('/people')).text()).match(/href="\/people\/([0-9a-f-]{36})/)?.[1]);
const shots = [
  ['today', '/today', ['desktop', 'tablet', 'phone']],
  ['job-pipeline', `/jobs/${job}?tab=pipeline`, ['desktop', 'tablet']],
  ['people', '/people', ['desktop', 'phone']],
  ['candidate', `/people/${cand}`, ['desktop', 'tablet', 'phone']],
  ['outreach', `/outreach?candidate=${cand}`, ['desktop', 'tablet', 'phone']],
  ['calls', '/calls', ['desktop', 'phone']],
  ['reports', '/reports', ['desktop', 'tablet']],
  ['settings', '/settings/integrations', ['desktop']],
];
for (const [name, path, kinds] of shots) {
  for (const k of kinds) {
    await page.setViewportSize(sizes[k]);
    await page.goto(base + path, { waitUntil: 'networkidle' });
    await page.screenshot({ path: `${out}${name}-${k}.png`, fullPage: false });
    console.log(`${name}-${k}.png`);
  }
}
const anon = await browser.newContext({ viewport: sizes.desktop });
const lp = await anon.newPage();
for (const k of ['desktop', 'phone']) { await lp.setViewportSize(sizes[k]); await lp.goto(`${base}/login`); await lp.screenshot({ path: `${out}login-${k}.png` }); console.log(`login-${k}.png`); }
await browser.close();
