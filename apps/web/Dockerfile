# syntax=docker/dockerfile:1.7
# InsightAxis web app. Build context: repository root (npm workspaces).
FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_fund=false npm_config_audit=false
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/indicators/package.json packages/indicators/
COPY packages/patterns/package.json packages/patterns/
COPY packages/ew-engine/package.json packages/ew-engine/
COPY packages/agent/package.json packages/agent/
RUN npm ci --engine-strict --ignore-scripts --no-audit --no-fund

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

FROM cgr.dev/chainguard/wolfi-base@sha256:74d536b01031e1db25591bbad60e580f3cd971931b0137514156327da6b1ab3b AS run
RUN apk add --no-cache libstdc++ libatomic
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
