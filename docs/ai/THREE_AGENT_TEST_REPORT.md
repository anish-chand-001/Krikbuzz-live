# Krikbuzz Live — Three-Agent AI Test & Verification Report

**Date:** 2026-12-26  
**Honest Verification Policy:** Every verification tier is reported strictly by actual execution evidence.

---

## 1. Automated Verification Summary

| Verification Level | Status | Evidence / Exact Result |
|---|---|---|
| **TypeScript (`pnpm type-check`)** | ✅ **PASS** | `tsc --noEmit` exited `0` (`0` errors) |
| **Unit & Mock-Provider Tests (`pnpm test`)** | ✅ **PASS** | **`36/36` test files, `360/360` tests passed**, `Type Errors: no errors`, duration `8.12s` (includes `scenario.test.ts` 6/6, `voice.test.ts` 11/11, `commentary-lifecycle-poll.test.ts` 1/1, `multilingual.test.ts` 40/40, `analyst.test.ts` 6/6, `analytics.test.ts` 6/6, `client.test.ts` 15/15) |
| **Production Build (`pnpm build`)** | ✅ **PASS** | Next.js `14.2.20` compiled, linted, type-checked, `22/22` static pages generated, all 6 new Voice routes + updated Analysis/Ask routes verified (`0 B` client JS on API routes) |
| **Local PostgreSQL Migration `0007`** | ✅ **PASS** | Applied strictly to `127.0.0.1:5433/krikbuzz_live_dev` (`17` statements, RLS `true` on all 4 AI tables, enum values verified, existing `2` matches / `486` deliveries / `3` users preserved) |
| **Local PostgreSQL Integration E2E (`three-agent-local-e2e.ts`)** | ✅ **PASS** | `ALL_THREE_AGENTS_LOCAL_E2E_PASSED`: Intelligence v2.0 DB + cache, Analyst `innings_summary` dedupe & outbox event, Ask EN + Hinglish hypothetical + Devanagari + PATCH + cursor pagination + atomic `message_count` + strict User B isolation, Voice metadata persistence & strict User B audio isolation |
| **Real Gnani API Capability Probes** | ✅ **PASS** | **TTS (`timbre-v3.0`, `Shivani`)**: EN WAV `200` (`2578 ms`, `64,044 B`), HI MP3 `200` (`3051 ms`, `41,856 B`), Hinglish WAV `200` (`1729 ms`, `122,924 B`). **STT (`prisma-v3.0`, `indic-auto`)**: EN `200` (`2862 ms`, `en-IN`), HI `200` (`5707 ms`, `hi-IN`, exact `"जीत के लिए अभी कितने रन चाहिए"`), Hinglish `200` (`729 ms`, `hi-IN`, `"अभी टीम को चौबीस बॉल्स में छत्तीस रन्स चाहिए जीतने के लिए।"`). |
| **Real Gnani Full Voice E2E (`three-agent-local-e2e.ts`)** | ✅ **PASS** | Real Gnani Timbre WAV → Gnani Prisma STT (`498 ms`, `"What is the current score"`, `en-IN`) → `askTheMatch()` on local PG `demo` match (`"Australia XI are 234/5 in 19.3 overs (Target 233)."`) → Gnani Timbre MP3 TTS (`1351 ms`, `61,824 B`) → User A fetch OK / User B rejected (`404`). |
| **Browser E2E (Playwright)** | ⚠️ **Not executed in this session** | Real headless browser flow + simulated mic capture was not executed after the new Voice tab edits. |
| **Real Device Microphone Test** | ⚠️ **Not executed** | Requires human verification on physical iOS Safari / Android Chrome / Desktop Chrome. |
| **Production Migration / Deployment** | ❌ **Not executed** | Intentionally untouched per production safety rules (requires explicit owner approval). |

---

## 2. Known Remaining Limitations & Human Approvals Needed

1. **Production database migration:** `0007_ai_three_agent_hardening.sql` (and `0006` if not yet on prod) must be reviewed and applied with explicit owner approval and backup confirmation.
2. **Real device microphone verification:** Test `VoiceAssistantPanel` on physical mobile Safari (MP4/AAC capture) and Chrome Android/Desktop (WebM/Opus → `ffmpeg` transcode). Ensure `ffmpeg` is installed on the deployment host.
3. **Browser E2E pass:** Run Playwright against the running local web + WS + worker stack (`demo` match) across `320`–`1920` px viewports to confirm visual layout, keyboard focus, and simulated media recording states.
4. **Fallback Gnani account:** `GNANI_API_KEY_FALLBACK` is currently unset/placeholder; failover activates automatically once a valid second key is provided.
5. **TTS rate limit:** Free/PAYG Timbre accounts allow 1 req/s per API key; our server serializes outbound TTS calls and gracefully falls back to text answers with a **Generate Speech** retry button under load.
6. **Evon Romanized Hindi script bias:** Verified earlier that `evon-v3.5` prefers Devanagari output even for Latin-script Hindi prompts; factual & hypothetical intents are unaffected because they are composed deterministically in the matching Latin script, and open-ended LLM script mismatches are caught by `isResponseScriptCompatible()`.
