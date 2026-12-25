# Production readiness checklist

Status as of 25 December 2026. "Owner" items need console access only the owner has.

| Item | Status |
|---|---|
| ZITADEL project, roles and web client created; owner granted workspace_admin | Done by the install module |
| MFA required for Kestrel users in ZITADEL | **Owner**: enable for your account (or a Kestrel-only organisation policy). The shared instance policy was not changed because Headroom uses it |
| Public DNS `kestrel.peterjkelly.com` | Done (owner) |
| TLS and HSTS through the existing Caddy | Done |
| No published database, ClamAV or app ports | Verified by the module |
| Secrets as files, outside images and git | Done |
| Master key and backup key copies on the home host | Done |
| Least-privilege database roles | Done |
| Malware scanning (ClamAV) | Running; first signature download takes a few minutes |
| AI through the LiteLLM gateway with a budget key | Done |
| Gmail | **Owner**: Google Cloud project and OAuth client (`docs/GOOGLE_OAUTH_SETUP.md`) |
| Krisp | **Owner/recruiters**: webhook secret and Krisp settings (`docs/KRISP_SETUP.md`) |
| Retention policy adopted and documented | **Owner**: Settings, Privacy (examples are not legal advice) |
| Self-hosted deployer, blue/green, rollback | Installed with the module |
| Nightly encrypted backups to the QNAP share | Installed; test restore recorded in `docs/BACKUP_RESTORE.md` |
| Health monitoring (guardian) | Installed: public readiness and deployer health |
| GitHub ruleset and security features | **Owner**: `docs/GITHUB_CONFIGURATION.md` |
| ChatGPT MCP | Planned, disabled |
| Automated tests | 36 unit and integration tests pass; visual capture script for screenshots |
| End-to-end browser test suite | Partial: visual capture only; the UAT script covers the flow manually |
