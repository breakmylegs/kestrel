# Backup and restore

## What is backed up, and when
Nightly, as part of the home lab's Oracle backup (host timer at 03:40, stage script on the VM), `backup.sh` writes ONE file:
`kestrel.tar.age`, encrypted with age to a recipient whose private key exists only on the home Proxmox host. Inside:

| File | Content |
|---|---|
| `kestrel.dump` | PostgreSQL custom-format dump, verified with `pg_restore --list` before packaging |
| `documents.tar` | The document volume. Files are already envelope-encrypted with the master key |
| `compose.yml`, `kestrel.env`, `images.env` | Non-secret configuration and the live image tags |
| `migrations.txt` | Applied migration names |
| `manifest.sha256` | Hashes of the above |

The host pulls it to the QNAP backup share and keeps 14 days of changes (Home Ops retention). A row is added to
`integration_health_event` (provider `backup`) so Reports shows the last backup. The deployer also takes a verified
`pg_dump` before applying migrations (`/var/backups/kestrel/predeploy-<sha>-<time>.dump`).

## Not in the backup (deliberately)
The master key and the age private key. Both are held on the home host in its own encrypted configuration backup, with
copies on the VM (master key only). Without the master key, documents and stored credentials cannot be decrypted.

## Restore prerequisites
- The backup file, the age private key, the master key.
- A VM with Docker and the Home Ops `oracle-kestrel` module (or the same compose file and secrets layout).

## Full restore
1. Decrypt on the host: `age -d -i /root/kestrel/backup-age.key kestrel.tar.age | tar -x -C /tmp/kestrel-restore`.
2. `cd /tmp/kestrel-restore && sha256sum -c manifest.sha256`.
3. Install with the module (fresh secrets are generated) and put the original master key into `/opt/kestrel/secrets/master_key`
   before the first start.
4. Stop web and worker. Restore the database:
   `docker exec -i kestrel-postgres pg_restore -U postgres -d kestrel --clean --if-exists --no-owner --role=kestrel_owner < kestrel.dump`.
5. Restore documents into the volume: `tar -C $(docker volume inspect -f '{{.Mountpoint}}' kestrel_documents) -xf documents.tar`
   and `chown -R 1000:1000` that folder.
6. Start the colour in `images.env` (or let the deployer build `main`). Check `/health/ready`.
7. Re-apply any deletions made after the backup date.

## Individual document recovery
A single CV can be recovered from a restored copy of the database and volume (in a temporary stack) and exported through
the app. There is no per-file restore in the live system; restored files keep the same storage names and wrapped keys.

## Oracle VM lost
Provision a new VM, restore the home host's configuration (it holds the master key and age key), run the module, then the
full restore above. Point DNS at the new address. Users sign in again; Gmail connections survive (tokens are in the
database, encrypted with the master key).

## Document encryption key lost
If the master key is lost everywhere, encrypted documents, Gmail refresh tokens, Krisp keys and webhook secrets are
unrecoverable. The database rows remain. Recovery: generate a new key, mark documents as purged, ask users to reconnect
Gmail and re-enter Krisp keys, rotate webhook secrets, and re-upload CVs where needed.

## Test restore
RESULT: passed on 25 Dec 2026, 16:48 UTC, against the production backup (no candidate data existed yet).

| Step | Result |
|---|---|
| Nightly backup script run by hand | 204 KB encrypted bundle, 3 migrations recorded |
| Decrypt with the age key held only on the Proxmox host (sent over stdin into tmpfs, never written to the VM disk) | ok |
| Manifest SHA-256 check (dump, documents, compose, env, image tags, migrations) | 6 of 6 OK |
| `pg_restore --exit-on-error` into a throwaway Postgres container with no network | ok |
| Row counts restored compared with live (migrations, workspaces, users, activity, audit events) | 3, 1, 2, 0, 13 in both |
| Clean-up (container stopped, decrypted files removed) | done |

Document decryption after restore is proven by the integration tests (envelope encryption round trip) rather than this
run, because no CV had been uploaded yet. Repeat this test after real data exists: the script is in Home Ops
`docs/deployment/RUNBOOK.md`.
