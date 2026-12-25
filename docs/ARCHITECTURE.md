# Architecture

A modular monolith plus one worker. Business rules and permissions live in `packages/core`, so the web app, the worker and a
future MCP endpoint share them.

```mermaid
flowchart LR
  user([Recruiter browser]) -->|HTTPS| dns[Public DNS<br/>kestrel.peterjkelly.com]
  krispsvc([Krisp]) -->|webhook + secret header| dns
  dns --> caddy[Existing Caddy on the Oracle VM]
  caddy -->|active colour| blue[web-blue<br/>Next.js]
  caddy -.->|inactive colour| green[web-green<br/>Next.js]
  subgraph vm[Oracle VM, Docker Compose]
    blue & green --> pg[(PostgreSQL<br/>internal network)]
    blue & green --> docs[(Encrypted document volume)]
    blue & green --> clam[ClamAV clamd<br/>internal network]
    worker[Worker<br/>durable queue] --> pg
    worker --> docs
    deployer[kestrel-deploy<br/>systemd timer, 90 s] -->|blue/green, Caddy switch| caddy
  end
  blue & green -->|OIDC code + PKCE| zitadel([ZITADEL id.peterjkelly.com])
  blue & green & worker -->|gmail.send| google([Google OAuth and Gmail API])
  worker -->|API key, polling fallback| krispsvc
  worker -->|chat completions, redacted text| ai([Home LiteLLM gateway<br/>or OpenAI / Anthropic])
  deployer -->|anonymous git ls-remote / fetch| gh([Public GitHub repository])
  vm -->|nightly age-encrypted bundle| qnap([Home QNAP backup share])
```

## Code layout
| Path | Role |
|---|---|
| `apps/web` | Next.js App Router: pages, server actions, route handlers (auth, uploads, document viewer, exports, Krisp webhook, Google OAuth, health) |
| `apps/worker` | Background worker: documents, Krisp events and sync, AI analyses, retention, housekeeping. Bundled with esbuild |
| `packages/core` | Config, crypto, logging, permissions, audit and activity, durable queue, domain services, AI orchestration, redaction and prompts |
| `packages/db` | Drizzle schema, PGlite/node-postgres client, SQL migrations and runner |
| `packages/integrations` | LiteLLM, OpenAI and Anthropic providers, Google OAuth and Gmail, Krisp API client, ClamAV INSTREAM |
| `infra` | ClamAV image, in-container smoke checks |
| `scripts` | dev, seed, lint, verify, public-repo audit |
| `tests` | unit, integration (PGlite), visual capture |

## Key decisions
- **Queue in PostgreSQL** (`job_queue`, `FOR UPDATE SKIP LOCKED`) instead of Redis. Jobs survive restarts; locks expire.
- **Providers behind ports** (`packages/core/src/providers.ts`). The CRM works when any provider is missing or failing.
- **Envelope encryption** for documents, HKDF-derived sub-keys from one master key for credentials, documents, payloads
  and suppression hashes.
- **Append-only** activity, audit and stage-history tables enforced by database triggers.
- **Deterministic evidence coverage**: weighted share of confirmed criteria with evidence, computed by the app, never by the model.
- **Workspace-aware schema**: one workspace is seeded, every business row carries `workspace_id`.
- **Least-privilege database roles**: `kestrel_owner` for migrations, `kestrel_app` for data access.

## Request path
Caddy terminates TLS and appends `X-Forwarded-For`. The proxy layer (`apps/web/proxy.ts`) sets a per-request CSP nonce and
strips any client-supplied identity headers. Pages resolve the session from the cookie only and call core services with an
`Actor`. Server actions are origin-checked by Next.js; route handlers check origin and a CSRF token.

## External data flows
See `docs/DATA_PROTECTION.md` for exactly what each provider receives.
