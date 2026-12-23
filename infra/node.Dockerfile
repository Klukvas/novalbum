# API, worker and web from one build, so all three always run the same version.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
# `extra-ca` lets a build behind a TLS-inspecting proxy pass its certificate: --secret id=extra-ca,src=ca.crt
RUN --mount=type=secret,id=extra-ca NODE_EXTRA_CA_CERTS=/run/secrets/extra-ca npm i -g pnpm@10.28.0
WORKDIR /app

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY config/package.json config/
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY scripts/package.json scripts/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store --mount=type=secret,id=extra-ca NODE_EXTRA_CA_CERTS=/run/secrets/extra-ca pnpm install --frozen-lockfile --filter '!@app/e2e' --filter '!@app/scripts'
COPY . .
# Brand values end up in the client bundle; set them at build time.
ARG NEXT_PUBLIC_BRAND_NAME NEXT_PUBLIC_BRAND_DOMAIN NEXT_PUBLIC_BRAND_SUPPORT_EMAIL NEXT_PUBLIC_BRAND_ABUSE_EMAIL NEXT_PUBLIC_BRAND_LEGAL_ENTITY
ARG API_URL=http://api:4000
ENV API_URL=$API_URL
RUN DATABASE_URL=postgresql://build pnpm build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @app/api deploy --legacy --prod /out/api && cp -r apps/api/dist /out/api/ && cp -r apps/api/prisma apps/api/prisma.config.ts apps/api/lightroom /out/api/
# `pnpm deploy` makes a fresh dependency tree, which has the Prisma package but not the client generated for this schema.
RUN cp -r "$(realpath apps/api/node_modules/@prisma/client)/../../.prisma" "$(realpath /out/api/node_modules/@prisma/client)/../../" && cd /out/api && node -e "require('@prisma/client').PrismaClient"

# --- migrations: the Prisma CLI is a dev dependency, so it stays out of the running images
FROM build AS migrate
WORKDIR /app/apps/api
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/seed.js"]

# HEIC decoding (libde265) is built into libheif on bookworm; newer Debian and Ubuntu split it into libheif-plugin-libde265.
FROM node:22-bookworm-slim AS api
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tini ffmpeg libheif-examples libimage-exiftool-perl fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /out/api ./
USER node
ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/main.js"]

FROM node:22-bookworm-slim AS web
RUN apt-get update && apt-get install -y --no-install-recommends curl tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /app/legal ./legal
COPY --from=build --chown=node:node /app/content ./content
USER node
ENTRYPOINT ["tini", "--"]
CMD ["node", "apps/web/server.js"]
