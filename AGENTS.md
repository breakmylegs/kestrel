# Instructions for coding agents (Codex and others)

## What Kestrel is
A recruiter CRM and screening workbench. Next.js App Router web app (`apps/web`), a background worker (`apps/worker`),
domain services with the permission layer (`packages/core`), Drizzle schema and SQL migrations (`packages/db`), provider
adapters (`packages/integrations`: AI, Google, Krisp, ClamAV). PostgreSQL in production, PGlite (embedded PostgreSQL) for
tests and local development. Sign-in through ZITADEL (OIDC). AI is decision support, never the decision.

## Source of truth
1. This file. 2. `README.md`. 3. `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/DATA_PROTECTION.md`.
4. `docs/DESIGN_PRINCIPLES.md` and the visual pack tokens in `apps/web/app/globals.css`. 5. The code: business rules live in
`packages/core/src/services`, permissions in `packages/core/src/permissions.ts`.

## Commands
| Purpose | Command |
|---|---|
| Install (exact lockfile) | `npm ci` |
| Dev server with synthetic data | `./scripts/dev.sh seed` once, then `./scripts/dev.sh` (http://localhost:3100) |
| Lint | `node scripts/lint.mjs` |
| Type check (packages, worker, tests) | `npx tsc -p tsconfig.json --noEmit` |
| Type check (web) | `npx tsc -p apps/web/tsconfig.json --noEmit` |
| Unit tests | `npx vitest run tests/unit` |
| Integration tests | `npx vitest run tests/integration` |
| Production build | `(cd apps/web && npx next build)` and `node apps/worker/build.mjs` |
| Everything the deployer checks | `./scripts/verify-local.sh` (add `--fast` to skip the build) |

## Database migrations
- Schema in `packages/db/src/schema.ts`. Generate SQL with `npm run db:generate`; commit the new file in
  `packages/db/migrations`.
- Hand-written SQL files are allowed; separate statements with `--> statement-breakpoint`.
- Never edit a migration that has been pushed (applied files are checksummed; the deploy fails).
- Expand and contract: add columns and tables first, make old code tolerate them, remove things in a later release.
  Drops, renames, type changes, `NOT NULL` on existing columns and bulk `UPDATE`/`DELETE` need the owner's approval on the
  server before they deploy (`kestrel-deploy approve <sha>`).
- Every business table has `workspace_id`.

## Security boundaries (never cross)
- Server-side permission checks in `packages/core` for every query and mutation. Hiding a button is not authorisation.
- No local passwords. No LinkedIn scraping or automation, ever. No tracking pixels. No sending without a person's explicit
  confirmation. No automatic reject, shortlist, rank or progress.
- Never infer protected characteristics; never analyse emotion, accent, honesty, personality or "culture fit".
- AI endpoints come from environment only. Direct providers accept only their official hosts.
- Never log secrets, tokens, CV text, transcripts or message bodies (use `logger` and `scrub`).
- Tests and fixtures use synthetic data only (example.test, 07700 900xxx).

## Never commit
`.env*` (except `.env.example`), `secrets/`, keys, certificates, `.data/`, database dumps, backups, real candidate data,
screenshots of real data, `.codehouse/`, `.work/`. Do not add `.github/workflows` (no GitHub Actions in this project).

## Working rules
- Preserve unrelated changes in the working tree. Do not reformat files you did not need to touch.
- Commit straight to `main`. There are no pull requests and no required branches. Before pushing:
  1. `./scripts/verify-local.sh` passes.
  2. `git pull --rebase origin main`, then re-run at least `./scripts/verify-local.sh --fast` if anything came in.
  3. `git push origin main`. Never force-push. Never rewrite published history.
- Never modify Home Ops, the server, Caddy, ZITADEL or production configuration from this repository.
- Inspect the final diff (`git diff --stat origin/main..HEAD` and the full diff) before pushing.
- You may commit and push when the user's task asks you to ship it. If they only asked for a change, commit and push only
  after they confirm.

## Definition of done
Feature works end to end, permissions enforced server-side, tests added or updated, `./scripts/verify-local.sh` passes, no
secrets or real data, docs updated if behaviour changed, pushed to `main`, and the deployed commit verified.

## Checking the deployment
The home lab polls `main` every 90 seconds, builds, tests and deploys blue/green. Usually live within 5 to 10 minutes (up to
about 20 when dependencies change). Confirm with:
```bash
curl -s https://kestrel.peterjkelly.com/health/version   # "commit" equals your pushed SHA
```
If the commit never appears, the lab kept the previous release because a stage failed. Ask the owner for
`kestrel-deploy status` or fix forward and push again.

## Final report (what to tell the user)
1. What changed and why (files). 2. Verification output summary (lint, typecheck, tests, build). 3. Commit SHA pushed.
4. Deployment check result (`/health/version`). 5. Anything not done, risks, follow-ups.
