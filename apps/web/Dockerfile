# syntax=docker/dockerfile:1.7
# InsightAxis web app. Build context: repository root (npm workspaces).
FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS deps
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_fund=false npm_config_audit=false
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/indicators/package.json packages/indicators/
COPY packages/patterns/package.json packages/patterns/
COPY packages/ew-engine/package.json packages/ew-engine/
COPY packages/agent/package.json packages/agent/
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM deps AS build
COPY apps/web apps/web
COPY apps/api/src/insightaxis_api/market_registry.json apps/api/src/insightaxis_api/market_registry.json
COPY packages/tsconfig.base.json packages/tsconfig.base.json
COPY packages/indicators packages/indicators
COPY packages/patterns packages/patterns
COPY packages/ew-engine packages/ew-engine
COPY packages/agent packages/agent
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time. Never put secrets here.
ARG NEXT_PUBLIC_APP_MODE=local
ARG NEXT_PUBLIC_BINANCE_WS_URL=wss://stream.binance.com:9443
ARG NEXT_PUBLIC_BYBIT_WS_URL=wss://stream.bybit.com
ENV NEXT_PUBLIC_APP_MODE=$NEXT_PUBLIC_APP_MODE \
    NEXT_PUBLIC_BINANCE_WS_URL=$NEXT_PUBLIC_BINANCE_WS_URL \
    NEXT_PUBLIC_BYBIT_WS_URL=$NEXT_PUBLIC_BYBIT_WS_URL
RUN npm run build --workspace @insightaxis/web

FROM cgr.dev/chainguard/wolfi-base@sha256:0832f44406b8c9adac5783a829e2cae1daa7a7f32f56e61135f13151995385fc AS run
RUN apk add --no-cache libstdc++
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
RUN node --version
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=1000:1000 /repo/apps/web/.next/standalone ./
COPY --from=build --chown=1000:1000 /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=1000:1000 /repo/apps/web/public ./apps/web/public
USER 1000:1000
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
