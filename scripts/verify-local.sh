#!/usr/bin/env bash
# verify-local.sh: the same gate the home-lab deployer runs, minus deployment. Run it before every push to main.
#   ./scripts/verify-local.sh          lint, typecheck, unit + integration tests, audit, production build
#   ./scripts/verify-local.sh --fast   skip the production build
# Exit code non-zero means: do not push.
set -euo pipefail
cd "$(dirname "$0")/.."
export NEXT_TELEMETRY_DISABLED=1
step() { printf '\n==> %s\n' "$1"; }
start=$(date +%s)
step "dependencies match the lockfile"; npm ci --ignore-scripts --no-audit --no-fund >/dev/null
step "lint"; node scripts/lint.mjs
step "typecheck (packages, worker, tests)"; npx tsc -p tsconfig.json --noEmit
step "typecheck (web)"; npx tsc -p apps/web/tsconfig.json --noEmit
step "unit and integration tests"; NODE_ENV=test npx vitest run --reporter=dot
step "secret and public-repository audit"; bash scripts/audit-public-repo.sh
if [ "${1:-}" != "--fast" ]; then
  step "production build (web)"; (cd apps/web && NODE_ENV=production npx next build >/dev/null)
  step "production build (worker, migrations)"; node apps/worker/build.mjs >/dev/null
fi
printf '\nverify-local: PASSED in %ss\n' $(( $(date +%s) - start ))
