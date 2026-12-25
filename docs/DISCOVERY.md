# Discovery (25 December 2026)

What was found in the home lab before building, and the decisions it led to. Internal addresses are recorded only in the
private Home Ops repository.

## Home Ops conventions
- Home Ops is the source of truth: house rules, topology, secrets list, runbooks.
- Every change is a g2-build module with preflight, apply, verify and rollback, run on the Proxmox host. Back up before
  every change; roll back only what the run created.
- The Oracle VM is reached through the Proxmox host. Monitoring is "guardian" on the host (alerts to Slack). Central logs go
  to VictoriaLogs. CrowdSec protects the VM's public ports.
- Secrets live in 0600 files on the host and on the VM, never in git.
- AI in the lab goes through a LiteLLM gateway with per-app budget keys; the VM reaches it through one narrow door on the
  edge proxy (chat completions only).

## Oracle VM
| Item | Found |
|---|---|
| Shape | Oracle Cloud A1, 2 OCPU, 12 GB, aarch64, Ubuntu 22.04 |
| Free memory | about 6.8 GB available, 4 GB swap |
| Disk | 200 GB, about 127 GB free, no volume encryption inside the VM |
| Docker | 28.1.1 (held), Compose 2.35, buildx 0.23 |
| Reverse proxy | Caddy in Docker on the `proxy_net` network, Caddyfile bind-mounted, JSON access logs via snippet `g2log` |
| Identity | ZITADEL v4.22.1 at https://id.peterjkelly.com (shared with Headroom), PostgreSQL 17 |
| Other tenants | Minecraft (AMP), Tripboard, Blockmind, Headroom, Family time, Haven, CrowdSec |
| Backups | host timer `g2-oracle-backup` at 03:40 runs a stage script on the VM and pulls `/var/tmp/g2-backup` to the QNAP backup share, 14 days of changes |
| Firewall | ufw: 80 and 443 public, SSH only on the tailnet |

## Constraints that shaped the design
- `*.home.peterjkelly.com` resolves publicly to a LAN address, so it cannot serve an internet-facing app. Public apps on the
  VM use `<name>.peterjkelly.com`. Chosen: https://kestrel.peterjkelly.com (A record added by the owner, DNS only).
- The lab has no Cloudflare API access; DNS changes are manual.
- The official `clamav/clamav` image publishes amd64 only. Kestrel builds a small Debian-based clamd image for arm64.
- No disk encryption inside the VM, so documents use application envelope encryption (AES-256-GCM per file).
- The live database and documents stay on the VM's local disk; the QNAP receives only encrypted backups.
- ZITADEL is shared, so instance-wide policies (MFA) were not changed. MFA is an owner step.
- Builds run on the VM (native arm64) inside a resource-limited BuildKit builder.
- Browser tests never run on the lab (a Home Ops lesson); they run on a laptop.

## Ports and networks chosen
No new public ports. Web colours listen on 3000 inside Docker only, reachable from Caddy over `proxy_net`. PostgreSQL and
ClamAV are on an internal network with no route out.
