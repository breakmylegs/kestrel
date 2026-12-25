# Contributing to Kestrel

## The model
Collaborators push directly to `main`. There are no pull requests and no GitHub Actions. This is deliberate: the team is
small and trusted, and the quality gate is the home-lab deployer. It builds and tests every new commit on `main` in
isolation and only replaces the live release when everything passes, so a broken commit cannot take the site down. Your job
before pushing is to run the same checks locally.

## First-time setup
1. Accept the collaborator invitation (GitHub email or https://github.com/breakmylegs/kestrel/invitations).
2. Authenticate git: `gh auth login` (HTTPS, browser) or add an SSH key to your GitHub account.
3. Clone and install:
   ```bash
   git clone https://github.com/breakmylegs/kestrel.git && cd kestrel
   npm ci
   npx playwright install chromium   # optional, only for screenshots
   ./scripts/dev.sh seed && ./scripts/dev.sh
   ```
4. Open http://localhost:3100 and use a "Test sign-in" role.

## Every change
```bash
git pull --rebase origin main
# make the change (or let Codex make it; see docs/BROTHER_ONBOARDING.md)
./scripts/verify-local.sh
git add -A && git commit -m "Short imperative summary"
git pull --rebase origin main      # re-run verify-local --fast if anything came in
git push origin main
```
Never force-push. Keep commits focused.

## After pushing
Watch https://kestrel.peterjkelly.com/health/version until `commit` shows your SHA (5 to 10 minutes, up to about 20 after a
dependency change). If it does not appear, the deployer rejected the commit and kept the previous release. Fix forward.

## Reverting a defective change
```bash
git revert <sha>
./scripts/verify-local.sh --fast
git push origin main
```
The deployer ships the revert like any other commit. The owner can also roll back instantly on the server.

## Rules
See `AGENTS.md`. In short: synthetic data only, server-side permissions, no secrets, no LinkedIn automation, no sending
without confirmation, AI never decides.
