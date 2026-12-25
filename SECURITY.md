# Security policy

## Reporting a vulnerability
Do not open a public issue. Use GitHub's private vulnerability reporting on this repository (Security tab, "Report a
vulnerability"), or contact the repository owner directly. Include steps to reproduce. Please do not test against the live
site with real data or attempt denial of service.

## Scope
The Kestrel application code in this repository. The home-lab infrastructure (server, proxy, identity provider, deployer)
is managed separately and is out of scope for public reports, though issues seen through the public site are welcome.

## What is in place
- Sign-in only through the organisation's OpenID Connect provider (code flow with PKCE, state and nonce). No passwords.
- Server-side sessions, `__Host-` HttpOnly, Secure, SameSite cookies. Every query and mutation checks workspace and role.
- Strict nonce-based Content Security Policy, HSTS, `X-Frame-Options`, `nosniff`, same-origin checks and CSRF tokens.
- Uploads: size limits, content sniffing, macro and archive rejection, malware scanning, envelope encryption at rest.
- Krisp webhooks: secret header compared in constant time, schema validation, body limits, rate limits, idempotency.
- Credentials (OAuth refresh tokens, API keys, webhook secrets) encrypted with AES-256-GCM under a key held outside the database.
- AI: deterministic redaction before any text leaves, prompts that treat sources as untrusted evidence, strict output schemas.
- Logs redact secrets and personal data. No third-party analytics or telemetry.
- The public repository is scanned for secrets (`scripts/audit-public-repo.sh`, gitleaks on every deploy).

Details: `docs/SECURITY.md` and `docs/THREAT_MODEL.md`.
