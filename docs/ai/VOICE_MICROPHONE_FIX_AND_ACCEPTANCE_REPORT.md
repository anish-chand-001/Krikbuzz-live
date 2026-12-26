# Voice Assistant — Microphone Permission Fix & Acceptance Report

**Date:** 2026-12-26  
**Scope:** Root-cause fix for `Microphone permission was denied`, **Enable Voice** pre-permission modal, explicit permission state machine, hardened `MediaRecorder` lifecycle, real NDJSON stage progress, automated unit tests, Playwright simulated-media E2E + visual checks, and real Gnani multilingual Voice end-to-end verification.

---

## 1. Exact Root Cause

[`next.config.js`](../../next.config.js) was sending **`Permissions-Policy: ..., microphone=(), ...`** on every HTTP response. That header forces Chrome, Safari, Edge, and Firefox to unconditionally reject `navigator.mediaDevices.getUserMedia({ audio: true })` with `DOMException: NotAllowedError` ("Permission denied") without ever showing the native browser permission prompt — even on `localhost` and HTTPS origins.

**Fix:**
- Updated `Permissions-Policy` in `next.config.js` from `microphone=()` to **`microphone=(self)`** (allows only Krikbuzz Live's own origin while keeping third-party frames blocked).
- Added **`media-src 'self' blob:`** to the Content Security Policy so both same-origin API audio streams and `blob:` playback URLs work cleanly across browsers.

Full root-cause breakdown: [VOICE_MICROPHONE_PERMISSION_AUDIT.md](VOICE_MICROPHONE_PERMISSION_AUDIT.md).

---

## 2. Files Changed & Created

- **Modified:**
  - `next.config.js` — `microphone=(self)` & `media-src 'self' blob:`.
  - `src/ai/agents/voice/voice.service.ts` — optional `onProgress` stage callback (`transcribing`, `thinking`, `synthesizing`).
  - `src/app/api/matches/[id]/voice/route.ts` — optional `Accept: application/x-ndjson` real-time stage stream (backward-compatible JSON response preserved).
  - `src/components/match/ai/voice/VoiceAssistantPanel.tsx` — integrates `EnableVoiceModal`, explicit permission state machine (`unsupported`, `unknown`, `prompt`, `requesting`, `granted`, `denied`, `error`), Permissions API `change` listener, browser-specific site settings guide, hardened `MediaRecorder` lifecycle (`onerror`, double-submit lock, late-resolve unmount cleanup, `track.stop()`), real stage labels, **Retry Audio** button, and accessible text fallback.
- **Created:**
  - `src/components/match/ai/voice/voice-media.ts` — pure capability check, MIME negotiation, platform detection, site settings instructions, Permissions API wrapper, and `DOMException` classifier.
  - `src/components/match/ai/voice/EnableVoiceModal.tsx` — compact centered modal with mic icon, **Enable Voice** title, privacy copy, **Continue** / **Not now**, focus management, Escape close, close icon, reduced-motion-safe animation.
  - `src/components/match/ai/voice/voice-media.test.ts` — 7 unit tests.
  - `src/components/match/ai/voice/VoiceAssistantPanel.test.tsx` — 4 SSR markup tests.
  - `tests/e2e/voice-assistant.e2e.ts` — 4 Playwright tests (headers, modal + Not now + Continue, denied guidance + 9 viewports, simulated-media NDJSON recording/answer/playback).
  - `tests/integration/voice-multilingual-acceptance.ts` — 5-question real Gnani STT → Ask the Match → TTS verification against local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`).
  - `docs/ai/VOICE_MICROPHONE_PERMISSION_AUDIT.md` & this report.

---

## 3. Permission Flow & Browser States

| State | Behavior Verified |
|---|---|
| `prompt` / `unknown` (first visit) | Shows centered **Enable Voice** popup; **does NOT** call `getUserMedia` automatically. Clicking **Continue** invokes `navigator.mediaDevices.getUserMedia({ audio: true })` directly from the user gesture. Clicking **Not now** closes popup safely and remembers dismissal for the session. |
| `granted` | Skips popup, shows **Microphone ready · Max 30 seconds**, allows direct **Tap to Speak** recording. Releases test stream tracks immediately after grant and releases recording tracks on stop/cancel/unmount. |
| `denied` / blocked | Shows `"Microphone access is blocked. Enable it in your browser's site settings to use voice."` with **Try again**, expandable browser-specific **Site settings help** (Chrome Desktop, Chrome Mobile, Safari iOS, Safari Desktop), and **Use text instead**. Never loops permission prompts. |
| `permission_dismissed` | Recoverable message keeping state in `prompt` so users can retry cleanly. |
| `unsupported` | Detects insecure HTTP context (`!window.isSecureContext`), missing `navigator.mediaDevices.getUserMedia`, or missing `MediaRecorder`, disables mic button with clear explanation, preserves text fallback. |
| `error` | Classifies `NotFoundError` (no mic), `NotReadableError` (busy mic / OS block), `OverconstrainedError` / `AbortError`, and `SecurityError`. |

### Supported MIME Types Negotiated
1. `audio/webm;codecs=opus`
2. `audio/webm`
3. `audio/ogg;codecs=opus`
4. `audio/mp4;codecs=mp4a.40.2`
5. `audio/mp4`
*(Falls back to browser default `new MediaRecorder(stream)` when `isTypeSupported` returns false for all candidates.)*

---

## 4. Verification Matrix (Honest Evidence Tiers)

| Tier | Status | Evidence |
|---|---|---|
| **TypeScript (`pnpm type-check`)** | ✅ **PASS** | Exit `0`, `0` errors |
| **Unit & Mocked Tests (`pnpm test`)** | ✅ **PASS** | **`38/38` files, `371/371` tests passed** (`8.81s`), `0` type errors (includes `voice-media.test.ts` 7/7, `VoiceAssistantPanel.test.tsx` 4/4, `voice.test.ts` 11/11) |
| **Production Build (`pnpm build`)** | ✅ **PASS** | Next.js `14.2.20` compiled, `22/22` static pages, `/matches/[id]` (`180 B` / `133 kB`) |
| **Live HTTP Headers** | ✅ **PASS** | Verified on `http://localhost:3000/matches/demo`: `Permissions-Policy: ..., microphone=(self), ...` and `media-src 'self' blob:` |
| **Playwright Simulated-Media E2E** | ✅ **PASS** | **`4/4` tests passed** (`20.4s`) in headless Chromium (`1259`): headers, Enable Voice modal (`Not now` / `Continue` / zero auto `getUserMedia`), denied guidance, simulated WAV recording → NDJSON stages → transcript → grounded answer → `Play Answer`, zero horizontal overflow at `320, 360, 375, 390, 430, 768, 1024, 1366, 1920` px |
| **Visual Screenshots Inspected** | ✅ **PASS** | `voice-enable-modal-1366.png`, `voice-enable-modal-375.png`, `voice-denied-guidance-1366.png`, `voice-denied-guidance-375.png`, `voice-completed-1366.png` |
| **Real Gnani Multilingual Voice E2E** | ✅ **PASS** | All 5 questions passed through real **Gnani Timbre v3.0 → Prisma v3.0 STT → Ask the Match (local PG `demo` seq #260) → Timbre v3.0 TTS MP3** (results below) |
| **Real Browser Physical Mic** | ⚠️ **Not executed** | Requires human click in Chrome/Safari with a physical microphone |
| **Physical iOS / Android Device** | ⚠️ **Not executed** | Requires HTTPS dev origin (or production/staging) and physical phones |

### Real Gnani Multilingual Voice Results (Local PG `demo` Match, `seq #260`)

| Case | Detected Lang | STT Transcript | Intent | Grounded Answer | STT / TTS Latency | Audio |
|---|---|---|---|---|---|---|
| `EN_SCORE` | `en-IN` | `"What is the current score"` | `CURRENT_SCORE` | `Australia XI are 234/5 in 19.3 overs (Target 233).` | `714 ms` / `1004 ms` | MP3 ready |
| `EN_RRR` | `en-IN` | `"How many runs are required to win"` | `RUNS_REMAINING` | `Australia XI need 0 runs from 3 legal balls to win (target 233, current score 234/5).` | `1072 ms` / `1562 ms` | MP3 ready |
| `HI_OVERS` | `hi-IN` | `"अभी कितने ओवर बाकी हैं?"` | `OVERS_REMAINING` | `पारी 2 में अभी 0.3 ओवर (3 वैध गेंदें) बाकी हैं।` | `626 ms` / `990 ms` | MP3 ready |
| `HINGLISH_RUNS` | `hi-IN` | `"कितने रन चाहिए जीतने के लिए?"` | `RUNS_REMAINING` | `Match jeetne ke liye Australia XI ko 0 runs chahiye 3 legal balls mein (target 233).` | `634 ms` / `956 ms` | MP3 ready |
| `HINGLISH_KOHLI` | `hi-IN` | `"विराट कोहली का स्कोर क्या है?"` | `PLAYER_SCORE` | `Virat Kohli ne abhi tak batting nahi ki hai.` | `649 ms` / `1235 ms` | MP3 ready |

---

## 5. Remaining Limitations & Startup Instructions

1. **Physical device test:** Test on real iPhone Safari (MP4/AAC capture, autoplay policy) and Android Chrome (WebM/Opus → `ffmpeg` transcode) over an HTTPS origin.
2. **Note on `localhost` vs LAN IP:** `http://localhost:3000` is treated as a secure context by desktop browsers. Accessing a dev server via LAN IP requires HTTPS (e.g., mkcert/local reverse proxy).
3. **Browser restart required after `next.config.js` change:** Restart any already-running `next dev` / `next start` server so the updated `Permissions-Policy: microphone=(self)` header takes effect.
4. **Local startup:**
   ```bash
   docker compose up -d postgres
   pnpm dev              # http://localhost:3000 (serves microphone=(self))
   pnpm start:realtime   # ws://localhost:4001/ws
   pnpm start:simulator  # Simulator + Commentary + Analyst workers
   ```
