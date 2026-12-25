# Kestrel

Kestrel is an evidence-first recruiter sourcing CRM and screening workbench. It keeps jobs, candidates, CVs, LinkedIn and
Gmail outreach, Krisp call transcripts and AI-assisted evidence review in one place. AI is decision support only: it never
rejects, ranks or progresses a candidate, and every finding links back to its source.

The product name is configurable (`APP_NAME`). The visual design comes from the "Talent Workbench" visual pack
(`docs/design/`, assets in `apps/web/public`).

## What it does
- Jobs with recruiter briefing notes, confirmed criteria (AI can suggest, a person confirms) and configurable pipelines.
- People: manual entry, CV upload, CSV import with preview, duplicate detection and controlled merge.
- CV storage: sniffed, malware-scanned, envelope-encrypted at rest, text extracted locally with page and paragraph anchors.
- Outreach: LinkedIn drafts you copy and mark sent by hand, Gmail sends that need explicit confirmation (exactly once,
  uncertain results resolved by a person), templates with versions, follow-up plans as dated tasks.
- Calls: Krisp webhook or API ingestion, unmatched-call queue, speaker roles, consent status, evidence findings with timestamps.
- Reports backed by real queries, every figure drills down to the records, CSV export.
- Privacy: retention policies chosen by an administrator, review queue, DSAR-style export, deletion with crypto-shredding.

## Quick start (local, no secrets needed)
```bash
npm ci
./scripts/dev.sh seed     # embedded PostgreSQL (PGlite) in .data/dev with synthetic data
./scripts/dev.sh          # http://localhost:3100, use the "Test sign-in" buttons on the login page
```
Synthetic data only: example.test addresses and the 07700 900xxx drama range. Test sign-in exists only when
`TEST_AUTH=true` and `NODE_ENV` is not production.

Screenshots for visual checks: `node tests/visual/capture.mjs` writes to `tests/visual/out/` (ignored by git).

## Architecture in one paragraph
A TypeScript monorepo: `apps/web` (Next.js App Router, UI, route handlers, server actions), `apps/worker` (background jobs on
a PostgreSQL-backed durable queue), `packages/core` (domain services and the permission layer, shared by web and worker),
`packages/db` (Drizzle schema, explicit SQL migrations), `packages/integrations` (AI providers, Google, Krisp, ClamAV).
Sign-in is ZITADEL over OpenID Connect. Production runs on a home-lab Oracle VM behind its existing Caddy and is deployed by a
self-hosted watcher that polls `main`. See `docs/ARCHITECTURE.md`.

## Contributing
Collaborators push straight to `main` after `./scripts/verify-local.sh` passes. There are no pull requests and no GitHub
Actions: the home lab builds, tests and deploys every new commit and keeps the current release if anything fails. Read
`AGENTS.md` and `CONTRIBUTING.md` first.

## Documentation
| Topic | File |
|---|---|
| Codex and agent instructions | `AGENTS.md` |
| Contributing, onboarding | `CONTRIBUTING.md`, `docs/BROTHER_ONBOARDING.md`, `docs/LOCAL_DEVELOPMENT.md` |
| Architecture, discovery, design | `docs/ARCHITECTURE.md`, `docs/DISCOVERY.md`, `docs/DESIGN_PRINCIPLES.md` |
| Deployment, rollback, runbook | `docs/DEPLOYMENT.md`, `docs/ROLLBACK.md`, `docs/RUNBOOK.md` |
| Security | `SECURITY.md`, `docs/SECURITY.md`, `docs/THREAT_MODEL.md`, `docs/PUBLIC_REPOSITORY_CHECKLIST.md` |
| Data protection, backups | `docs/DATA_PROTECTION.md`, `docs/BACKUP_RESTORE.md` |
| Integrations | `docs/GOOGLE_OAUTH_SETUP.md`, `docs/KRISP_SETUP.md`, `docs/OPENAI_SETUP.md`, `docs/CHATGPT_MCP_SETUP.md` |
| Reports | `docs/REPORT_DEFINITIONS.md` |
| GitHub settings | `docs/GITHUB_CONFIGURATION.md` |
| Readiness and acceptance | `docs/PRODUCTION_READINESS.md`, `docs/UAT_SCRIPT.md` |

Live: https://kestrel.peterjkelly.com (`/health/version` shows the deployed commit).
