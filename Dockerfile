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
# The code belongs to root and is read-only for the node user that runs it; node
# only writes to .next/cache, where Next.js keeps its runtime caches.
# The standalone server does not copy public/ or .next/static on its own.
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# The image has no sources: the file tracer would copy src/.../child.ts (see outputFileTracingExcludes in next.config.ts).
RUN test ! -e src
# Migrations run at startup from drizzle/ under the working directory; the
# standalone output does not trace SQL files, so they are copied here.
COPY --from=builder /app/drizzle ./drizzle
# Self-contained commands (pnpm build:cli): docker compose exec app node cli/reset-admin.mjs (or purge-now,
# reconcile-now, reindex-knowledge), the preload that takes the client IP from the TCP peer (src/platform/http/client-ip.ts) and the
# knowledge core's extraction child (cli/knowledge-extract.mjs, with the PDF engine chunk in cli/assets/):
# the app starts it with node, an empty environment and a 256 MB heap to read PDF and DOCX files.
COPY --from=builder /app/dist/cli ./cli
RUN mkdir -p .next/cache && chown node:node .next/cache
USER node
EXPOSE 3000
CMD ["node", "--import", "./cli/client-ip-preload.mjs", "server.js"]