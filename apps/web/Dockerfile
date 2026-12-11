# syntax=docker/dockerfile:1.7
# InsightAxis web app. Build context: repository root (npm workspaces).
FROM node:24-slim AS deps
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_fund=false npm_config_audit=false
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/indicators/package.json packages/indicators/
COPY packages/patterns/package.json packages/patterns/
COPY packages/ew-engine/package.json packages/ew-engine/
COPY packages/agent/package.json packages/agent/
RUN npm ci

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
ARG NEXT_PUBLIC_API_URL=http://localhost:8000
ARG NEXT_PUBLIC_BINANCE_WS_URL=wss://stream.binance.com:9443
ARG NEXT_PUBLIC_BYBIT_WS_URL=wss://stream.bybit.com
ARG NEXT_PUBLIC_RELAY_WS_URL=ws://localhost:8000
ENV NEXT_PUBLIC_APP_MODE=$NEXT_PUBLIC_APP_MODE \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_BINANCE_WS_URL=$NEXT_PUBLIC_BINANCE_WS_URL \
    NEXT_PUBLIC_BYBIT_WS_URL=$NEXT_PUBLIC_BYBIT_WS_URL \
    NEXT_PUBLIC_RELAY_WS_URL=$NEXT_PUBLIC_RELAY_WS_URL
RUN npm run build --workspace @insightaxis/web

FROM node:24-slim AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
