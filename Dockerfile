# syntax=docker/dockerfile:1
# Pinned by digest because tags can be rebuilt. Update tag and digest together.
ARG NODE_IMAGE=node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS deps
# Node 25+ no longer bundles corepack, so pnpm is installed at the pinned version.
RUN npm install --global pnpm@12.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS builder
COPY . .
RUN pnpm build:widget && pnpm build && pnpm build:cli

FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# The standalone server does not copy public/ or .next/static on its own.
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
# Migrations run at startup from drizzle/ under the working directory; the
# standalone output does not trace SQL files, so they are copied here.
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
# Self-contained CLI commands (pnpm build:cli): docker compose exec app node cli/reset-admin.mjs
COPY --from=builder --chown=node:node /app/dist/cli ./cli
USER node
EXPOSE 3000
CMD ["node", "server.js"]