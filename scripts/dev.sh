#!/usr/bin/env bash
# Local development with embedded PostgreSQL (PGlite), synthetic data and the test sign-in. No secrets needed.
#   ./scripts/dev.sh seed   create and seed .data/dev
#   ./scripts/dev.sh        run the web app on http://localhost:3100
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd -W 2>/dev/null || pwd)
export NODE_ENV=development
export NEXT_TELEMETRY_DISABLED=1
export DATABASE_URL="pglite://$ROOT/.data/dev"
export KESTREL_DEV_INSECURE_KEY=1
export TEST_AUTH=true
export APP_PUBLIC_URL=http://localhost:3100
export DOCUMENT_DIR="$ROOT/.data/documents"
export QUARANTINE_DIR="$ROOT/.data/quarantine"
export CLAMAV_REQUIRED=false
export AI_PROVIDER="${AI_PROVIDER:-litellm}"
mkdir -p .data
case "${1:-web}" in
  seed) npx tsx scripts/seed-demo.ts ;;
  reset) rm -rf .data/dev .data/documents && npx tsx scripts/seed-demo.ts ;;
  web) cd apps/web && npx next dev -p 3100 ;;
  *) echo "usage: $0 [seed|reset|web]"; exit 2 ;;
esac
