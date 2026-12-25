# Configuration reference

This is the content intended for `.env.example` (a local tool policy blocked creating that file in this session; copy this
block into `.env.example` if you want one). Placeholders only. In production, secrets are files mounted into the containers
and read through the `*_FILE` variables. Variables are parsed in `packages/core/src/config.ts`.

```ini
NODE_ENV=production
APP_NAME=Kestrel
APP_TAGLINE=Recruiting signal, made clear
APP_PUBLIC_URL=https://kestrel.example.com
APP_ALT_URLS=
KESTREL_ENVIRONMENT=production

# Database (app role: data access only; migrations use the owner role)
DATABASE_URL_FILE=/run/secrets/database_url
DATABASE_POOL_MAX=5

# 32 random bytes, base64 or hex. Encrypts documents and stored credentials. Keep an offline copy.
KESTREL_MASTER_KEY_FILE=/run/secrets/master_key

# Identity (ZITADEL)
OIDC_ISSUER=https://id.example.com
OIDC_CLIENT_ID=<client-id>
OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc_client_secret
OIDC_ROLE_CLAIM=urn:zitadel:iam:org:project:roles
OIDC_SCOPES=openid profile email urn:zitadel:iam:org:project:roles
WORKSPACE_SLUG=default
# Used only when creating the workspace. Existing names are preserved.
WORKSPACE_NAME="Celtic FC"
TRUST_PROXY_HOPS=1

# AI: litellm (default), openai, anthropic or none. Endpoints are set here only.
AI_PROVIDER=litellm
LITELLM_BASE_URL=<ai-gateway-url>/v1
LITELLM_API_KEY_FILE=/run/secrets/litellm_api_key
# OPENAI_BASE_URL=https://api.openai.com/v1       official host only
# OPENAI_API_KEY_FILE=/run/secrets/openai_api_key
# ANTHROPIC_BASE_URL=https://api.anthropic.com    official host only
# ANTHROPIC_API_KEY_FILE=/run/secrets/anthropic_api_key
AI_MODEL_ANALYSIS=smart
AI_MODEL_DRAFTING=fast
AI_TIMEOUT_MS=90000

# Google (per-user Gmail send)
GOOGLE_CLIENT_ID=<google-client-id>
GOOGLE_CLIENT_SECRET_FILE=/run/secrets/google_client_secret
GOOGLE_REDIRECT_URI=https://kestrel.example.com/api/integrations/google/callback

# Krisp
KRISP_API_BASE=https://api.krisp.ai
WEBHOOK_MAX_BYTES=2097152

# Documents and malware scanning
DOCUMENT_DIR=/data/documents
QUARANTINE_DIR=/data/quarantine
UPLOAD_MAX_BYTES=15728640
CLAMAV_HOST=kestrel-clamav
CLAMAV_PORT=3310
CLAMAV_REQUIRED=true

# Optional ChatGPT MCP endpoint (planned, disabled)
MCP_ENABLED=false
MCP_AUDIENCE=

LOG_LEVEL=info
# Development only, refused in production: TEST_AUTH=true, KESTREL_DEV_INSECURE_KEY=1
```

## Rules enforced at boot
- `TEST_AUTH=true` with `NODE_ENV=production` stops the process.
- `AI_PROVIDER=openai` or `anthropic` refuses any host other than `api.openai.com` or `api.anthropic.com` over https.
- A LiteLLM URL with credentials in it is refused. A missing LiteLLM URL means "AI not configured", not a crash.
