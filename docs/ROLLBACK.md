# Rollback

## A bad commit is live (it passed the checks but behaves wrongly)
Fastest, on the server (owner):
```bash
sudo kestrel-deploy rollback
```
This picks the previous known-good immutable image (no rebuild), starts it as the inactive colour, runs the smoke checks,
switches Caddy, verifies the public site and records the rollback. Then revert the commit on `main`, otherwise the deployer
tries it again after the 24-hour cool-down:
```bash
git revert <sha> && git push origin main
```

## Without server access
Revert on `main` and push. The deployer ships the revert like any other commit, usually within 10 minutes.

## A deploy failed
Nothing to do: the previous release kept serving. Check `sudo kestrel-deploy status` and
`sudo kestrel-deploy logs <sha>`, fix forward and push.

## Stop deployments
`sudo kestrel-deploy disable` (creates `/etc/kestrel-deployer/disabled`). The poller still records new commits but builds
and deploys nothing. `sudo kestrel-deploy enable` resumes.

## Database
Rollbacks never downgrade the schema. Migrations follow expand and contract so the previous release still works. If a
migration itself corrupted data, restore the pre-migration dump the deployer took (`/var/backups/kestrel/predeploy-*.dump`)
following `docs/BACKUP_RESTORE.md`. The dump name is recorded in the attempt's metadata.

## Removing Kestrel completely
Done from Home Ops (the install module's rollback removes the containers, volumes, folders, service account, timer, Caddy
block, AI key, guardian checks and backup hook it created). The ZITADEL project is left in place and can be deleted in the
ZITADEL console.
