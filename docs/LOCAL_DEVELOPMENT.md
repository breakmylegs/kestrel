# Local development

## Requirements
Node.js 24 (`.nvmrc`: 24.15.0), npm 11, Git. No Docker, PostgreSQL or secrets are needed locally.

## Run it
```bash
npm ci
./scripts/dev.sh seed     # creates .data/dev (embedded PostgreSQL) with synthetic jobs, people, outreach and calls
./scripts/dev.sh          # http://localhost:3100
./scripts/dev.sh reset    # wipe and reseed
```
`scripts/dev.sh` sets `TEST_AUTH=true`, an insecure development key, a local document folder and `CLAMAV_REQUIRED=false`.
The login page shows test sign-in buttons for the four roles. These never work in production.

On Windows use Git Bash. Only one process can open the PGlite folder at a time, so stop the dev server before running
`seed`.

## Checks
```bash
node scripts/lint.mjs
npx tsc -p tsconfig.json --noEmit
npx tsc -p apps/web/tsconfig.json --noEmit
npx vitest run tests/unit
npx vitest run tests/integration
./scripts/verify-local.sh          # all of the above plus the audit and production builds
```
Integration tests run against in-memory PGlite with mocked Google, Krisp, AI and ClamAV providers.

## Screenshots
`npx playwright install chromium` once, then with the dev server running: `node tests/visual/capture.mjs`. Output goes to
`tests/visual/out/` (ignored). Never run browser tests on the home lab.

## AI locally
AI is optional. To try it, set `AI_PROVIDER` and the provider's URL and key in your shell before `./scripts/dev.sh`. Without
it the CRM works normally and AI buttons explain why they are unavailable.
