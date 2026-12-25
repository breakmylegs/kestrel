# syntax=docker/dockerfile:1.7
# Kestrel image: one image runs the web app, the worker and the migration step (different commands).
# Stages: deps -> verify (lint, typecheck, tests; no secrets) -> build -> runtime (non-root, no build tools).
# Build args are release metadata only. No secret is ever passed to or copied into the build.
ARG NODE_IMAGE=node:24.15.0-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /src
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_audit=false npm_config_fund=false npm_config_update_notifier=false
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/integrations/package.json packages/integrations/
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts

FROM deps AS verify
COPY . .
ENV CI=1 NODE_ENV=test KESTREL_TEST=1
RUN node scripts/lint.mjs \
 && npx tsc -p tsconfig.json --noEmit \
 && npx tsc -p apps/web/tsconfig.json --noEmit \
 && npx vitest run --reporter=dot \
 && touch /verified

FROM deps AS build
COPY --from=verify /verified /verified
COPY . .
ENV NODE_ENV=production
RUN cd apps/web && npx next build && cd ../.. && node apps/worker/build.mjs

FROM deps AS prod-deps
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM ${NODE_IMAGE} AS runtime
ARG KESTREL_COMMIT=unknown
ARG KESTREL_BUILT_AT=unknown
ARG KESTREL_VERSION=0.1.0
LABEL org.opencontainers.image.title="kestrel" \
      org.opencontainers.image.source="https://github.com/breakmylegs/kestrel" \
      org.opencontainers.image.revision="${KESTREL_COMMIT}" \
      org.opencontainers.image.created="${KESTREL_BUILT_AT}" \
      org.opencontainers.image.version="${KESTREL_VERSION}"
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    KESTREL_COMMIT=${KESTREL_COMMIT} KESTREL_BUILT_AT=${KESTREL_BUILT_AT} KESTREL_VERSION=${KESTREL_VERSION} \
    KESTREL_MIGRATIONS_DIR=/app/packages/db/migrations DOCUMENT_DIR=/data/documents QUARANTINE_DIR=/data/quarantine
COPY --from=prod-deps --chown=root:root /src/node_modules ./node_modules
COPY --from=prod-deps --chown=root:root /src/package.json ./package.json
COPY --from=build --chown=root:root /src/packages ./packages
COPY --from=build --chown=root:root /src/apps/web/package.json /src/apps/web/next.config.ts ./apps/web/
COPY --from=build --chown=root:root /src/apps/web/.next ./apps/web/.next
COPY --from=build --chown=root:root /src/apps/web/public ./apps/web/public
COPY --from=build --chown=root:root /src/apps/worker/dist ./apps/worker/dist
COPY --chown=root:root infra/smoke.mjs ./infra/smoke.mjs
# Code is root-owned and read-only to the app user; only /data (documents) and the Next cache tmpfs are writable.
RUN rm -rf apps/web/.next/cache && mkdir -p /data apps/web/.next/cache && chown node:node /data apps/web/.next/cache
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "node_modules/next/dist/bin/next", "start", "apps/web", "-p", "3000"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=4 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
