# syntax=docker/dockerfile:1.7
# Animal Tracker API - production image (Dokploy / any Docker host).
# Build context: the backend/ folder.

ARG NODE_VERSION=22

# ---------- deps + Prisma client ----------
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY prisma ./prisma
# Full install so the Prisma CLI can generate the client (postinstall) and tsc can build.
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---------- runtime ----------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=4000 \
    UPLOAD_DIR=/app/uploads \
    PROCESS_TYPE=all \
    RUN_MIGRATIONS=true \
    RUN_SEED=false

WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json .sequelizerc ./
COPY --chown=node:node prisma ./prisma
COPY --from=build --chown=node:node /app/dist ./dist
# Migrations/seeders (sequelize-cli) live in src/database; seeders reuse the TS services via tsx.
COPY --chown=node:node src ./src
COPY --chown=node:node docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh \
  && mkdir -p /app/uploads && chown node:node /app/uploads

USER node
EXPOSE 4000
# Photos live here - mount a persistent volume in Dokploy.
VOLUME ["/app/uploads"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "docker-entrypoint.sh"]
