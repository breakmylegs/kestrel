# GitHub configuration (owner steps)

GitHub is source control only. No Actions, no workflows, no required status checks (there is no GitHub CI to report them).
Collaborators push straight to `main` with no pull requests (owner's decision). The home-lab deployer is the quality gate.

## 1. Visibility
The repository `breakmylegs/kestrel` is already public. Run `bash scripts/audit-public-repo.sh` after any history change.

## 2. Add a collaborator
Settings, Collaborators, Add people, choose **Write**. Or:
```bash
gh api -X PUT repos/breakmylegs/kestrel/collaborators/<username> -f permission=push
```

## 3. Protect main (force pushes and deletion only)
Settings, Rules, Rulesets, New branch ruleset: name `protect-main`, enforcement **Active**, target **Default branch**,
rules: **Block force pushes** and **Restrict deletions**. Leave "Require a pull request" and "Require status checks" off
(direct pushes are the model and there is no CI). No bypass list is needed. Or:
```bash
gh api -X POST repos/breakmylegs/kestrel/rulesets --input - <<'JSON'
{"name":"protect-main","target":"branch","enforcement":"active",
 "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}},
 "rules":[{"type":"non_fast_forward"},{"type":"deletion"}]}
JSON
```
Why: the deployer relies on `main` history being append-only. Linear history is optional; `git pull --rebase` keeps it tidy.

## 4. Merge settings
Not relevant without pull requests. You may leave the defaults.

## 5. Free security features for public repositories
Settings, Code security: enable **Secret scanning**, **Push protection**, **Dependabot alerts** (not Dependabot version
update PRs, which would need pull requests). Or:
```bash
gh api -X PATCH repos/breakmylegs/kestrel --input - <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON
gh api -X PUT repos/breakmylegs/kestrel/vulnerability-alerts
gh api -X PUT repos/breakmylegs/kestrel/private-vulnerability-reporting
```
Check alerts under the Security tab. Rotate anything real that is reported.

## 6. Disable Actions explicitly (optional)
Settings, Actions, General: **Disable actions**. Or `gh api -X PUT repos/breakmylegs/kestrel/actions/permissions -F enabled=false`.

## 7. Remove a collaborator
Settings, Collaborators, Remove. Or `gh api -X DELETE repos/breakmylegs/kestrel/collaborators/<username>`.
They never had server, database or Home Ops access, so nothing else needs revoking.

## 8. Emergency: stop deployments
On the server: `sudo kestrel-deploy disable`. Pushes still land in GitHub but nothing is built or deployed until
`sudo kestrel-deploy enable`.

No personal access token is stored anywhere for this. The deployer reads the public repository anonymously.
