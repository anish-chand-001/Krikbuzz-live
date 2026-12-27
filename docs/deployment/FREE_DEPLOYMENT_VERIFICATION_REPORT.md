# Krikbuzz Live — $0 Free Deployment Verification Report

**Date:** 2026-12-27  
**Status:** Read-only audit complete. **Zero Vercel deploys, zero Cloudflare routes/tunnels, zero DNS changes, zero AWS changes, and zero production DB migrations executed.**

## Audit & Verification Matrix

| Check | Status | Notes |
| --- | --- | --- |
| `vercel` CLI installed locally | **Not installed** | Can use `npx vercel login` (OAuth) or GitHub → Vercel web UI |
| `cloudflared` / `wrangler` installed locally | **Not installed** | Install `cloudflared` for `$0` Tunnel ingress to `localhost:4001` |
| Official Marketplace plugins found | **Available (not installed)** | `vercel-plugin` and `cloudflare` cards surfaced to user |
| GitHub remote ready for Vercel import | **Verified** | `https://github.com/anish-chand-001/Krikbuzz-live.git` |
| Next.js `14.2.20` build & CSP compatibility | **Verified locally** | Production CSP already allows `connect-src 'self' wss: https:` |
| `argon2` native module on Vercel | **Needs 1-line config** | Add `serverComponentsExternalPackages: ['argon2']` in `next.config.js` (awaiting approval) |
| `output: 'standalone'` on Vercel | **Needs 1-line config** | Guard with `process.env.VERCEL ? undefined : 'standalone'` (awaiting approval) |
| `maxDuration` for AI/Voice serverless routes | **Needs config** | Add `export const maxDuration = 60` on `/voice`, `/ask`, `/analysis` (awaiting approval) |
| `DB_SSL_CA_PATH` on Vercel | **Flagged** | Leave blank on Vercel unless `certs/prod-ca-2021.crt` is included via `outputFileTracingIncludes` |
| Supabase production schema (`0002`–`0008`) | **BLOCKED (Owner Approval)** | Prod DB still has only `0000` & `0001` applied (`30` tables, `0` matches). Do NOT run prod workers against prod DB until migrated or use staging DB! |
| Upstash Redis REST (`true-bengal-263668.upstash.io`) | **Verified live (dev)** | `8/8` checks passed in `krikbuzz:development` |
| Live Vercel URL / Cloudflare Tunnel / Browser E2E | **Not yet executed** | Awaits approval & OAuth login |

## Minimal Pre-Deploy Code Edits (Proposed — Awaiting Your Approval)

1. `next.config.js`: set `output: process.env.VERCEL ? undefined : 'standalone'` and `experimental: { serverComponentsExternalPackages: ['argon2'] }` (keeps Docker builds intact AND makes Vercel serverless builds clean!).
2. Add `export const maxDuration = 60;` to `src/app/api/matches/[id]/voice/route.ts`, `ask/route.ts`, and `analysis/route.ts` (within Vercel Hobby's free `60s` limit!).
