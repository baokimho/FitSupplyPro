# Same immutable multi-platform Node/Alpine base for tooling and runtime.
FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api-gateway/package.json ./apps/api-gateway/package.json
COPY apps/auth-service/package.json ./apps/auth-service/package.json
COPY apps/catalog-service/package.json ./apps/catalog-service/package.json
COPY apps/inventory-service/package.json ./apps/inventory-service/package.json
COPY apps/order-service/package.json ./apps/order-service/package.json
COPY apps/cart-service/package.json ./apps/cart-service/package.json
COPY apps/payment-service/package.json ./apps/payment-service/package.json
COPY apps/shipping-service/package.json ./apps/shipping-service/package.json
COPY apps/notification-service/package.json ./apps/notification-service/package.json
COPY packages/shared/package.json ./packages/shared/package.json

FROM manifests AS dependencies
RUN npm ci --no-audit --no-fund && npm cache clean --force

FROM dependencies AS build
ARG SERVICE=api-gateway
COPY packages/shared ./packages/shared
COPY apps/${SERVICE} ./apps/${SERVICE}
# Clients are generated on Linux, never copied from a developer machine.
RUN if [ "$SERVICE" != api-gateway ]; then \
      node node_modules/prisma/build/index.js generate --config apps/$SERVICE/prisma.config.ts; \
    fi \
    && npm run build --workspace @shared/utils \
    && node node_modules/typescript/bin/tsc -p apps/$SERVICE/tsconfig.json \
    && if [ "$SERVICE" != api-gateway ]; then \
      cp -R apps/$SERVICE/src/generated apps/$SERVICE/dist/generated; \
    fi \
    && find apps/$SERVICE/dist packages/shared/dist -type f \
      \( -name '*.test.*' -o -name '*.map' \) -delete

FROM build AS development
ARG SERVICE=api-gateway
# Development alone needs writable compiled shared output and watcher children.
RUN chown -R node:node /app/apps /app/packages
USER node
CMD ["node", "--import", "tsx", "--watch", "apps/api-gateway/src/index.ts"]

FROM dependencies AS migration
ARG SERVICE=auth-service
COPY apps/${SERVICE}/prisma ./apps/${SERVICE}/prisma
COPY apps/${SERVICE}/prisma.config.ts ./apps/${SERVICE}/prisma.config.ts
WORKDIR /app/apps/${SERVICE}
USER node
CMD ["node", "/app/node_modules/prisma/build/index.js", "migrate", "deploy", "--config", "prisma.config.ts"]

FROM manifests AS production-dependencies
ARG SERVICE=api-gateway
# Locked devOptional CLI/compiler tools require omitting both dev and optional.
# Runtime uses Node TCP; optional pg-cloudflare adapter is not required.
RUN npm ci --omit=dev --omit=optional --workspace=$SERVICE --workspace=@shared/utils \
      --include-workspace-root --no-audit --no-fund \
    && npm cache clean --force

FROM node:22-alpine@sha256:fe4f6d74e20370acb04ad889077d14d0f64a9c8ea6a42bc60cddf1e844699914 AS runtime
# ponytail: Alpine fixes can outpace base-image releases; remove upgrade after a patched digest lands.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
ARG SERVICE=api-gateway
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app
COPY --from=production-dependencies /app/ ./
COPY --from=build /app/apps/${SERVICE}/dist ./apps/${SERVICE}/dist
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY docker/healthcheck.mjs ./docker/healthcheck.mjs
ENV SERVICE=${SERVICE}
COPY docker/start.mjs ./docker/start.mjs
USER node
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 CMD ["node", "/app/docker/healthcheck.mjs"]
CMD ["node", "docker/start.mjs"]
