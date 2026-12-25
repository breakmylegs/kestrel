# Runbook

Operational detail for the home lab (paths, guardian checks, secrets) is in the private Home Ops runbook 44. This is the
application view.

## Health
- `curl -s https://kestrel.peterjkelly.com/health/ready` shows each check (boot, database, migrations, worker, documents).
- `curl -s https://kestrel.peterjkelly.com/health/version` shows the live commit and colour.
- On the VM: `sudo kestrel-deploy status`.

## Common situations
| Situation | What to do |
|---|---|
| Ready says `worker: stale` | `sudo docker logs --tail 50 kestrel-worker`; restart with `sudo docker restart kestrel-worker`. Jobs resume from the queue |
| Uploads fail with "scanner unavailable" | ClamAV is starting or updating signatures (first start takes minutes). `sudo docker logs kestrel-clamav` |
| AI buttons say not configured | Expected without a provider. Check the AI key file and `AI_PROVIDER` settings; the CRM keeps working |
| Gmail "Needs reconnection" | The user reconnects in Settings, Integrations. Uncertain sends are resolved from the candidate's Outreach tab |
| Krisp calls not arriving | Settings, Integrations shows the last webhook time. See `docs/KRISP_SETUP.md` troubleshooting |
| Users signed out unexpectedly | Sessions expire after 12 hours idle or 7 days absolute |
| A deploy did not happen | `sudo kestrel-deploy status`, then `sudo kestrel-deploy logs <sha>` |
| Need to stop deploys | `sudo kestrel-deploy disable` |

## Queue
Pending, running and dead job counts are on Reports, Integration health. Dead jobs keep their last error (scrubbed). Old done
and dead jobs are pruned after 14 days.

## Data retention
Nothing is deleted automatically until an administrator adopts a retention policy (Settings, Privacy). Scheduled deletions
run in the worker's daily sweep.

## Logs
Containers log JSON to Docker's json-file driver (10 MB by 3 files), collected by the lab's log shipper. Logs never contain
CV text, transcripts, message bodies, tokens or keys.
