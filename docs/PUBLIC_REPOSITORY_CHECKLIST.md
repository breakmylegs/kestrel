# Public repository checklist

The repository is public. Before and after every push, nothing secret or personal may be in the tree or the history.

## The audit
```bash
bash scripts/audit-public-repo.sh
```
It scans locally and uploads nothing:
1. File names ever added in history (`.env`, keys, certificates, dumps, backups, databases, `secrets/`).
2. Secret patterns in every blob reachable from any ref (API keys, OAuth secrets, tokens, private keys, database URLs
   with passwords, generic `password=`/`token=` assignments). Values are masked in the report.
3. Private and tailnet IP addresses and personal email addresses in the current tree.
4. gitleaks (pinned 8.30.0) over full history when installed locally. The home-lab deployer always runs gitleaks 8.30.0 in a
   pinned container over each new commit and refuses to deploy on a finding.

Exit 0 means clean, 1 means a likely finding, 2 a tool error. `scripts/verify-local.sh` runs it.

## If something is found
1. Treat it as compromised: **rotate the credential first**, before anything else.
2. Remove it from the tree and commit.
3. If it is in history, rewriting history needs a backup of the repository first and a documented plan, because it breaks
   every clone. Rotation is what actually protects you; rewriting is clean-up.

## Never commit
`.env*` (except an example with placeholders), `secrets/`, keys, certificates, `.data/`, dumps and backups, real candidate
data or screenshots of it, home-lab addresses, `.codehouse/`, `.work/`.

## Last full check
The full history was scanned clean before the repository's first push and before each push since.
