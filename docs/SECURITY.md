# Security controls

| Area | Control as built | Where |
|---|---|---|
| Authentication | ZITADEL OIDC, code flow with PKCE (S256), state and nonce single-use, ID token signature, issuer, audience and expiry validated by openid-client. No local passwords, no self-registration (ZITADEL project requires a role) | `apps/web/app/api/auth/*`, `lib/server/oidc.ts` |
| Identity mapping | Users keyed by issuer and subject, never email alone. Roles from ZITADEL claims through admin-editable mappings; manual overrides audited | `services/identity.ts` |
| Sessions | Random 256-bit token, only its SHA-256 stored; `__Host-` cookie, HttpOnly, Secure, SameSite=Lax; 12 h idle, 7 day absolute; RP-initiated logout | `lib/server/session.ts` |
| Authorisation | Role permission matrix enforced in every core service; hiring managers scoped to their jobs; workspace isolation on every query; MCP needs role and scope | `packages/core/src/permissions.ts` |
| Proxy trust | Client IP from the hop Caddy appends (`TRUST_PROXY_HOPS`); identity headers stripped | `proxy.ts`, `session.ts` |
| CSRF | Next.js origin check on server actions; route handlers check Origin/Referer against public origins plus a per-session CSRF header | `lib/server/http.ts` |
| Headers | Nonce CSP with `strict-dynamic`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'`; HSTS at Caddy; nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, COOP, CORP | `proxy.ts`, `next.config.ts` |
| Uploads | 15 MB limit, content sniffing, extension and type agreement, macro, archive, executable and HTML rejection, quarantine, ClamAV, filename neutralised, random storage names | `services/documents.ts` |
| Document rendering | Served with `Content-Security-Policy: sandbox`, nosniff, no-store; DOCX converted and sanitised (no scripts, links, styles, images); extracted text rendered as text | `app/api/documents/*` |
| Encryption at rest | AES-256-GCM; per-document data keys wrapped by an HKDF sub-key; credentials and raw webhook payloads encrypted with associated data | `packages/core/src/crypto.ts` |
| Webhooks | Secret in header only, constant-time compare, 2 MB limit, JSON only, versioned schema, unknown events rejected, event-id idempotency, rate limits, processing queued | `app/api/webhooks/krisp/*`, `services/krisp.ts` |
| Email | gmail.send scope only; send only to stored addresses; row lock and send-attempt id; ambiguous timeouts never retried; header injection blocked | `services/outreach.ts` |
| AI | Deterministic redaction, delimited untrusted sources, delimiter injection neutralised, no tools, strict schemas, banned conclusions rejected, endpoints from env only, official hosts for direct providers | `packages/core/src/ai/*`, `packages/integrations/src/ai.ts` |
| SSRF | No server-side fetch of user-supplied URLs; LinkedIn URLs stored as links only; outbound hosts fixed by configuration | lint rule, config |
| Rate limits | PostgreSQL fixed-window buckets on login, webhooks, exports, OAuth | `lib/server/http.ts` |
| Logging | pino with path redaction and token and email scrubbing | `packages/core/src/logger.ts` |
| Audit | Separate append-only `audit_event` for logins, role changes, exports, downloads, integration changes, deletion | `packages/core/src/audit.ts` |
| Database | Owner and app roles; no published ports; internal network | Home Ops compose |
| Containers | Non-root, read-only root filesystem, all capabilities dropped, no-new-privileges, memory and CPU limits | Dockerfile, compose |
| Supply chain | Exact dependency pins and lockfile, `npm audit` script, gitleaks on deploy, public-repo audit, no third-party telemetry | `package.json`, scripts |

Outbound destinations: ZITADEL, Google OAuth and Gmail, Krisp, the configured AI gateway or provider, ClamAV signature
mirrors, and package registries during builds only.
