# Multi-stage Dockerfile for the restaurant table booking API.
# Targets: development (hot reload), migrate (one-off Prisma migrations),
#          build (intermediate), production (slim, non-root runtime).

FROM node:24-slim AS base
ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false
WORKDIR /app
# openssl is needed by the Prisma CLI / schema engine; ca-certificates for outbound HTTPS.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# ─────────────────────────── dependencies ───────────────────────────
# Full install (dev deps included): used by development, build and migrate.
FROM base AS deps
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# ─────────────────────────── development ────────────────────────────
# Source is bind-mounted in docker-compose for hot reload; node_modules stay in the image.
FROM base AS development
ENV NODE_ENV=development
COPY --from=deps /app/node_modules ./node_modules
COPY . .
EXPOSE 3000
CMD ["npm", "run", "start:dev"]

# ─────────────────────────── build ──────────────────────────────────
# Generates the Prisma client into dist, compiles TypeScript, then drops dev deps.
FROM deps AS build
ENV NODE_ENV=development
COPY . .
RUN npx prisma generate \
 && npm run build \
 && npm prune --omit=dev

# ─────────────────────────── production ─────────────────────────────
# Only what is needed to run: compiled dist (includes generated Prisma client),
# production node_modules and package.json. Runs as the unprivileged "node" user.
FROM base AS production
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./package.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/' + (process.env.API_PREFIX || 'api/v1') + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist/main.js"]

# ─────────────────────────── migrate ────────────────────────────────
# One-off service: runs `prisma migrate deploy`, then exits.
FROM deps AS migrate
ENV NODE_ENV=production
COPY prisma.config.ts ./
COPY prisma ./prisma
CMD ["npx", "prisma", "migrate", "deploy"]
