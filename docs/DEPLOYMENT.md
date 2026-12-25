# Deployment

GitHub is source control only. There are no GitHub Actions. A self-hosted watcher on the home lab deploys `main`. The
server-side implementation, configuration and secrets live in the private Home Ops repository; this is the public summary.

## Pipeline for each new commit on main
1. **Poll**, every 90 seconds, outbound, without credentials: `git ls-remote <public repo> refs/heads/main`. Only
   `refs/heads/main` is ever considered. Pull-request refs, forks and other branches are never fetched or built.
2. **Source**: fetch into a bare mirror with Git hooks disabled, check the SHA is the tip, export the tree with
   `git archive` into a clean scratch directory (no `.git`). Symlinks escaping the tree and `.github/workflows` are refused.
3. **Secret scan**: gitleaks (pinned image, no network, read-only) over the new commits.
4. **Build and verify**: BuildKit in a dedicated builder limited to 3 GB RAM and 1.5 CPU, with no production secrets. The
   Dockerfile's `verify` stage runs lint, both type checks and the full test suite. The runtime image is non-root and tagged
   `kestrel:sha-<full commit>` with OCI labels for source, revision and build time.
5. **Migrations**: the new image reports pending migrations. Destructive SQL (drops, renames, type changes, bulk updates or
   deletes, `NOT NULL` on existing columns) stops the deploy until the owner approves that exact commit. Otherwise the
   database is backed up with `pg_dump`, the backup is verified, then migrations run as the owner role.
6. **Candidate**: the new image starts as the inactive colour (blue or green) and must pass its container health check and
   in-container smoke checks (`infra/smoke.mjs`: readiness, version, login page, CSP, protected redirect, spoofed identity
   headers ignored, webhook refuses unauthenticated calls, test sign-in disabled).
7. **Cutover**: Caddy's upstream for the site is switched to the new colour, validated, then reloaded gracefully.
8. **Public verification** through https://kestrel.peterjkelly.com: `/health/version` shows the new commit, `/health/ready`
   is 200 and the login page renders. Only then is the commit recorded as live. Then the worker is moved to the new image.
9. **Failure at any stage** leaves the current release serving. A failure after cutover switches Caddy straight back.
   The failed commit is not retried for 24 hours unless a newer commit arrives or the owner runs `retry`.
10. **Drain**: the previous colour keeps running for 10 minutes, then stops. The last 5 successful images are kept for
    instant rollback.

Typical latency: 5 to 10 minutes from push to live (up to about 20 when dependencies change).

## Expand and contract
Releases must tolerate the previous and next schema. Rollbacks never downgrade the database, so a schema change must keep the
older release working.

## Runtime layout
`web-blue` and `web-green` (Next.js), `worker`, `postgres`, `clamav` in Docker Compose on the VM. Postgres and ClamAV sit on
an internal network with no route out and no published ports. The web colours are reachable only from the VM's Caddy.
Secrets are mounted files, never in images, environment files or builds.

## Health endpoints
- `/health/live`: process up.
- `/health/ready`: boot complete, database reachable, migrations applied, document volume writable, worker heartbeat recent.
  Independent of Google, Krisp and the AI provider.
- `/health/version`: app version, commit, build time, environment, colour.

See `docs/ROLLBACK.md` and `docs/RUNBOOK.md`.
