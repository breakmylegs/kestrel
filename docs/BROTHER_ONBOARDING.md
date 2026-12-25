# Onboarding: working on Kestrel with Codex

The brief proposed branches and pull requests. Peter chose direct pushes to `main` instead: no pull requests, no GitHub
Actions. The home lab is the safety net. It tests every commit on `main` and keeps the current live version if anything
fails. These steps reflect that.

## 1. Access
1. Accept the GitHub invitation to `breakmylegs/kestrel`.
2. Install Git, Node.js 24 (`.nvmrc` pins 24.15.0) and the GitHub CLI.
3. `gh auth login` (GitHub.com, HTTPS, log in with a browser). Or use an SSH key.

## 2. Get the code
```bash
git clone https://github.com/breakmylegs/kestrel.git
cd kestrel
npm ci
./scripts/dev.sh seed
./scripts/dev.sh     # http://localhost:3100, pick a test role on the sign-in page
```
You never need production secrets, SSH access or database access. Local development uses an embedded database and synthetic
data.

## 3. Start Codex
Open Codex (CLI, IDE or Codex Cloud) in the repository folder. Codex reads `AGENTS.md` automatically. Use this task prompt,
filling in the first line:

```text
Task: <describe the change in one or two sentences>

Follow AGENTS.md exactly. Steps:
1. git pull --rebase origin main.
2. Make the change with tests. Keep server-side permissions, synthetic data only, no secrets.
3. Run ./scripts/verify-local.sh and fix everything until it passes.
4. Show me the full diff and a summary before committing.
5. When I say "ship it": commit with a clear message, git pull --rebase origin main, re-run
   ./scripts/verify-local.sh --fast if anything came in, then git push origin main. Never force-push.
6. Wait about 10 minutes and check https://kestrel.peterjkelly.com/health/version shows the new commit.
7. Report: changes, verification results, commit SHA, deployment check.
```

## 4. Review before shipping
Read the diff Codex shows you. Check: does it do what you asked, are there tests, any secrets or real names, anything
touching security or permissions. Run the app locally and click through the change.

## 5. Ship
Codex commits and pushes to `main` when you say so, or do it yourself:
```bash
./scripts/verify-local.sh
git add -A && git commit -m "Summary"
git pull --rebase origin main
git push origin main
```

## 6. Check the deployment
`curl -s https://kestrel.peterjkelly.com/health/version`. When `commit` equals your SHA, it is live. If it never appears,
the deployer kept the previous version (a test, build or health check failed). Tell Peter, or fix and push again.

## 7. Undo a bad change
```bash
git revert <sha>
git push origin main
```
Peter can also run `kestrel-deploy rollback` on the server for an instant switch back.
