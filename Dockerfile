# syntax=docker/dockerfile:1.7
# Production multi-stage Dockerfile for Krikbuzz Live — Next.js Web & API Service
# Zero secrets or .env files are baked into this image.

FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate
WORKDIR /app

# 1. Install dependencies with frozen lockfile
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

# 2. Build Next.js standalone bundle
FROM base AS builder
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# Build-time public placeholders only; override via ECS task env / build args for real domain
ARG NEXT_PUBLIC_APP_URL=https://placeholder.krikbuzz.invalid
ARG NEXT_PUBLIC_API_URL=https://placeholder.krikbuzz.invalid
ARG NEXT_PUBLIC_WS_URL=wss://placeholder.krikbuzz.invalid/ws
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL

COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Download prebuilt musl binary for argon2 (skipped by --ignore-scripts) so /api/auth/login & /signup work in Alpine Linux.
RUN cd node_modules/.pnpm/argon2@0.31.0/node_modules/argon2 \
  && ./node_modules/.bin/node-pre-gyp install --fallback-to-build=false || \
  (apk add --no-cache python3 make g++ && ./node_modules/.bin/node-pre-gyp install --fallback-to-build && apk del python3 make g++)
# Build-only placeholders satisfy import-time Zod env checks during `next build`;
# NEVER persisted into the runner image — runtime strictly requires Secrets Manager values.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" \
    JWT_SECRET="build-only-placeholder-never-used-at-runtime-0000" \
    pnpm build

# 3. Minimal non-root production runtime
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/certs ./certs

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health | grep -q '"ok"' || exit 1

STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
