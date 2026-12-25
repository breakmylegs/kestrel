#!/usr/bin/env node
// Repository lint: fast, dependency-free checks for the rules this codebase relies on. Type correctness is checked by
// tsc separately. Exit 1 on any finding.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const SKIP = new Set(['node_modules', '.next', 'dist', '.data', '.work', '.codehouse', '.git', 'playwright-report', 'test-results', 'meta']);
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { if (SKIP.has(f)) continue; const p = join(d, f); const s = statSync(p); if (s.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs|js|sh|sql|md|json|css|yml|yaml)$/.test(f)) files.push(p); } };
walk(root);

const problems = [];
const add = (f, line, msg) => problems.push(`${relative(root, f)}:${line}  ${msg}`);
const RULES = [
  { test: /\bconsole\.(log|debug)\(/, where: /^(packages|apps)\/.*\.(ts|tsx)$/, not: /seed|build\.mjs|smoke|-cli\.ts$/, msg: 'use the structured logger, not console.log' },
  { test: /\b(it|describe|test)\.only\(/, where: /\.test\.ts$/, msg: 'focused test (.only) left in' },
  { test: /dangerouslySetInnerHTML/, where: /\.tsx$/, not: /app\/layout\.tsx$/, msg: 'dangerouslySetInnerHTML outside the reviewed theme script' },
  { test: /\beval\(|new Function\(/, where: /^(packages|apps)\/.*\.(ts|tsx)$/, msg: 'eval or new Function' },
  { test: /store:\s*true/, where: /^packages\/integrations\//, msg: 'OpenAI requests must use store=false' },
  { test: /\bfetch\(\s*['"`]https?:\/\/(www\.)?linkedin\.com/i, where: /\.(ts|tsx)$/, msg: 'never fetch LinkedIn server-side' },
];
for (const f of files) {
  const rel = relative(root, f).replace(/\\/g, '/');
  const text = readFileSync(f, 'utf8');
  if (text.includes('\r\n') && !rel.endsWith('.md')) add(f, 1, 'CRLF line endings');
  if (rel.startsWith('.github/workflows/')) add(f, 1, 'GitHub Actions workflows are not allowed in this repository');
  text.split('\n').forEach((line, i) => {
    for (const r of RULES) if (r.where.test(rel) && !(r.not && r.not.test(rel)) && r.test.test(line)) add(f, i + 1, r.msg);
  });
}
try { if (readdirSync(join(root, '.github', 'workflows')).length) problems.push('.github/workflows exists: GitHub Actions are not used'); } catch { /* none, as required */ }

if (problems.length) { console.error(problems.join('\n')); console.error(`\nlint: ${problems.length} problem(s)`); process.exit(1); }
console.log(`lint: ${files.length} files clean`);
