FROM node:24-slim

ARG APP_VERSION=0.1.0

LABEL org.opencontainers.image.title="lan-ops-cluster" \
      org.opencontainers.image.description="IKC LAN Operations MCP cluster monitoring console" \
      org.opencontainers.image.version="${APP_VERSION}"

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5195 \
    LAN_OPS_CLUSTER_DATA_DIR=/app/data

WORKDIR /app

COPY --chown=node:node package.json tsconfig.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node public ./public
COPY --chown=node:node docker/healthcheck.mjs ./docker/healthcheck.mjs

RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

EXPOSE 5195
VOLUME ["/app/data"]

HEALTHCHECK --interval=10s --timeout=4s --start-period=5s --retries=3 \
  CMD ["node", "/app/docker/healthcheck.mjs"]

CMD ["node", "server/index.ts"]
