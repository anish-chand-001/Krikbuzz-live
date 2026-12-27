# Krikbuzz Live — Docker Deployment Guide

## Images

- **[Dockerfile](file:///media/anish/DEV/Krikbuzz-live/Dockerfile)** (`krikbuzz-live-web`): 3-stage `node:22-alpine` build using Next.js `output: 'standalone'`, non-root `nextjs` user (`uid 1001`), `SIGTERM` shutdown, and `HEALTHCHECK` on `GET /api/health`.
- **[Dockerfile.worker](file:///media/anish/DEV/Krikbuzz-live/Dockerfile.worker)** (`krikbuzz-live-worker`): shared non-root `worker` image (`uid 1001`) running:
  - Realtime WS: `["pnpm", "start:realtime"]` (port `4001`)
  - Simulator + AI Workers: `["pnpm", "start:simulator"]` (`desired_count = 1`)
- **[.dockerignore](file:///media/anish/DEV/Krikbuzz-live/.dockerignore)**: explicitly excludes `.env`, `.env.*`, `node_modules`, `.next`, `docs`, `tests`, `infra`. Zero credentials are ever baked into images.

## Local Build & Smoke Test Commands

```bash
docker build \
  --build-arg NEXT_PUBLIC_APP_URL=https://example.com \
  --build-arg NEXT_PUBLIC_API_URL=https://example.com \
  --build-arg NEXT_PUBLIC_WS_URL=wss://example.com/ws \
  -t krikbuzz-web:local -f Dockerfile .

docker build -t krikbuzz-worker:local -f Dockerfile.worker .
```
