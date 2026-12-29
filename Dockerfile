# Ruuvi Home Lite backend + dashboard. Multi-arch: builds on linux/arm64
# (Raspberry Pi 5) and linux/amd64. No native modules.
FROM node:26-alpine AS builder

WORKDIR /app

# Workspace manifests first, for the dependency layer cache
COPY package*.json ./
COPY packages/shared/package*.json ./packages/shared/
COPY packages/backend/package*.json ./packages/backend/
COPY packages/frontend/package*.json ./packages/frontend/
RUN npm ci

COPY packages/ ./packages
COPY tsconfig.json ./
# Shown with the version on the settings page
ARG GIT_COMMIT=""
RUN GIT_COMMIT="$GIT_COMMIT" npm run build

FROM node:26-alpine AS production

RUN apk add --no-cache dumb-init curl openssl && \
    addgroup -g 1001 -S nodejs && \
    adduser -S ruuvi -u 1001 -G nodejs

WORKDIR /app

# node_modules holds the workspace links: @ruuvi-home/shared points at
# /app/packages/shared, which needs its manifest and build
COPY --from=builder --chown=ruuvi:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=ruuvi:nodejs /app/packages/shared/package.json ./packages/shared/
COPY --from=builder --chown=ruuvi:nodejs /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=ruuvi:nodejs /app/packages/backend/dist ./
COPY --from=builder --chown=ruuvi:nodejs /app/packages/frontend/dist ./public

# Optional HTTPS: web-server.crt and web-server.key in /app/certs
# state: what the Ruuvi Cloud importer (node cloud-import.js) remembers
RUN mkdir -p certs state && chown ruuvi:nodejs certs state

ENV PUBLIC_DIR=/app/public
USER ruuvi
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD curl -fsk https://localhost:3000/api/health || curl -fs http://localhost:3000/api/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.js"]
