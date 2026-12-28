# Duas imagens: "app" (aplicação e tela) e "migrate" (banco, com o CLI do Prisma). Nenhuma roda como root.
# syntax=docker/dockerfile:1
ARG NODE=node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f

FROM ${NODE} AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY tools/dev-idp/package.json tools/dev-idp/
COPY e2e/package.json e2e/
RUN npm ci --no-audit

FROM deps AS build
COPY tsconfig*.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# Só o que a API usa em execução, sem ferramentas de desenvolvimento.
FROM deps AS prod
RUN npm ci --no-audit --omit=dev --workspace @csd/api --workspace @csd/shared

FROM ${NODE} AS base
# O gerenciador de pacotes não é usado em execução.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn*
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

FROM base AS migrate
RUN apk add --no-cache openssl
COPY --from=prod /app/node_modules node_modules
# O motor de migração é baixado aqui, na construção, e não em execução.
RUN node node_modules/@prisma/engines/dist/scripts/postinstall.js && ls node_modules/@prisma/engines/schema-engine-*
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/prisma apps/api/prisma
COPY apps/api/prisma.config.ts apps/api/
WORKDIR /app/apps/api
USER node
CMD ["node", "dist/cli/migrate.js"]

FROM base AS app
COPY --from=prod /app/node_modules node_modules
RUN rm -rf node_modules/prisma node_modules/@prisma/engines node_modules/@prisma/studio-core node_modules/@prisma/dev node_modules/.bin
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/web/dist apps/web/dist
ENV WEB_DIST=/app/apps/web/dist PORT=3000
WORKDIR /app/apps/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]
