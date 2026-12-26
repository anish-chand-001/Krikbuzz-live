# Gnani Vachana Voice Capability Audit (STT & TTS)

**Date:** 2026-12-26  
**Scope:** Official documentation review and controlled live capability probes against `https://api.vachana.ai` using the existing project primary account (`GNANI_API_KEY_PRIMARY`, never printed or exposed).

---

## 1. Authentication & Base Platform

- **Base URL:** `https://api.vachana.ai`
- **Auth header:** `X-API-Key-ID: <api-key>` (note: distinct from Evon chat completions, which uses `Authorization: Bearer <api-key>`).
- **Existing key status:** `GNANI_API_KEY_PRIMARY` is configured and verified live for **Evon**, **Prisma STT**, and **Timbre TTS**. `GNANI_API_KEY_FALLBACK` is currently unset/placeholder and safely treated as unconfigured by `isConfiguredApiKey()`.

---

## 2. Speech-to-Text (STT) — Prisma (`prisma-v3.0`)

### Documented Capabilities
- **REST Endpoint:** `POST https://api.vachana.ai/stt/v3` (`multipart/form-data`).
- **Realtime Streaming Endpoint:** `wss://api.vachana.ai/stt/v3/stream` (raw 16-bit mono PCM at 8 kHz / 16 kHz). *Deferred for V1 in favor of reliable REST uploads with progress states and retry.*
- **Batch Endpoint:** `POST https://api.vachana.ai/stt/v3/batch/jobs` (not needed for short fan voice questions).
- **Models:** `prisma-v3.0` (recommended; must be specified explicitly), `prisma-v2.5`.
- **Form fields:**
  - `audio_file`: binary audio file upload.
  - `model`: `prisma-v3.0`.
  - `language_code`: `indic-auto` (auto language detection), `en-IN`, `hi-IN`, and 8 other Indic locales (`bn`, `gu`, `kn`, `ml`, `mr`, `pa`, `ta`, `te`).
  - Optional output styles documented: `verbatim`, `transcribe`, `code-mix`, `transliterate`.
- **Accepted formats (REST):** WAV, MP3, OGG, FLAC, AAC, M4A. *(Note: browsers frequently record `audio/webm;codecs=opus` via `MediaRecorder`; backend converts unsupported WebM uploads to 16 kHz mono WAV via `ffmpeg` when available, and client records WAV/OGG/MP4 when natively supported.)*
- **Limits:** Up to **30 seconds** per REST request; keep upload limit strict at **5 MB** (well below the 10 MB provider threshold).

### Live Account Probe Results (Verified 2026-12-26)

| Probe | Input | HTTP | Provider Request ID | Latency | `processing_time` | `detected_language_code` | Transcript Returned |
|---|---|---|---|---|---|---|---|
| English WAV | 64 KB `RIFF/WAVE` (`"Welcome to Krikbuzz Live."`) | **200** | `01a2b327-0e72-7eb0-a448-2ae750006259` | `2862 ms` | `0.124 s` | `en-IN` | `"Welcome to Cricbuzz Live"` |
| Hindi MP3 | 41 KB `audio/mpeg` (`"जीत के लिए अभी कितने रन चाहिए?"`) | **200** | `01a2b327-9193-78b2-857c-075f19ff9824` | `5707 ms` | `0.335 s` | `hi-IN` | `"जीत के लिए अभी कितने रन चाहिए"` |
| Hinglish WAV | 123 KB `RIFF/WAVE` (`"Abhi team ko 24 balls mein 36 runs chahiye jeetne ke liye."`) | **200** | `01a2b327-9bbb-7916-8f0d-f3e5d4dcc2b7` | `729 ms` | `0.187 s` | `hi-IN` | `"अभी टीम को चौबीस बॉल्स में छत्तीस रन्स चाहिए जीतने के लिए।"` |

### Verified JSON Response Shape
```json
{
  "success": true,
  "request_id": "01a2b327-...",
  "transcript": "...",
  "model": "prisma-v3.0",
  "processing_time": 0.187,
  "end_to_end_latency": 0.221,
  "detected_language_code": "hi-IN"
}
```

### Critical Integration Observation (Hinglish & Cricket Terms)
1. **Hinglish code-switching:** `prisma-v3.0` with `indic-auto` accurately understands Hinglish audio and transcribes it in **Devanagari script** (`"अभी टीम को चौबीस बॉल्स में छत्तीस रन्स चाहिए जीतने के लिए।"`). Notice English loanwords appear in Devanagari (`बॉल्स`, `रन्स`) and numbers as Hindi words (`चौबीस`, `छत्तीस`). Our Ask the Match language/entity layer handles Devanagari questions directly!
2. **Brand/player spelling:** `"Krikbuzz"` was transcribed phonetically as `"Cricbuzz"` — acceptable for general queries, and transcript editing in the UI lets fans fix any phonetic player/team name without re-uploading audio.

---

## 3. Text-to-Speech (TTS) — Timbre (`timbre-v3.0`)

### Documented Capabilities
- **REST Inference Endpoint:** `POST https://api.vachana.ai/api/v1/tts/inference`.
- **Streaming SSE:** `POST https://api.vachana.ai/api/v1/tts/sse` & WebSocket `wss://api.vachana.ai/api/v1/tts` (available for future lower-latency streaming; V1 uses REST returning clean playable `audio/mpeg` or `audio/wav`).
- **Model:** `timbre-v3.0` (34 voices, each speaking all 10 languages including `en-IN` and `hi-IN`).
- **Verified Voice:** `Shivani` (works seamlessly for `en-IN`, `hi-IN`, and Hinglish).
- **Other documented voices:** `Avinash`, `Lakshmi`, `Kalpana`, `Shubham`, `Prakash`, `Devansh`, `Yashraj`, `Chetana`, `Vasudha`, `Harshad`, `Riyaa`, etc. (case-sensitive; wrong model/voice pairing returns `400`).
- **Supported containers:** `wav`, `mp3` (`32k`–`192k`), `ogg` (Opus), `raw`, `mulaw`, `alaw`.
- **Sample rates:** `8000`, `16000`, `22050`, `24000`, `44100`, `48000` Hz.
- **Speed:** `0.8`, `1.0`, `1.2`.
- **Limits:**
  - Max **2,048 characters** per request (we enforce safe truncation/splitting at `1,200` chars for concise spoken cricket answers).
  - Rate limit (Free / Pay-as-you-go): **1 request/sec** per API key (`429 RATE_LIMITED`). Our server enforces serialized/bounded TTS requests + per-user rate limits + ephemeral TTS audio caching for replay.

### Live Account Probe Results (Verified 2026-12-26)

| Probe | Text | Model / Voice / Lang | Format | HTTP | Content-Type | Bytes | Latency |
|---|---|---|---|---|---|---|---|
| English WAV | `"Welcome to Krikbuzz Live."` | `timbre-v3.0` / `Shivani` / `en-IN` | `wav` 16 kHz | **200** | `audio/wav` (`RIFF`) | `64,044` | `2578 ms` |
| Hindi MP3 | `"जीत के लिए अभी कितने रन चाहिए?"` | `timbre-v3.0` / `Shivani` / `hi-IN` | `mp3` 24 kHz `128k` | **200** | `audio/mpeg` | `41,856` | `3051 ms` |
| Hinglish WAV | `"Abhi team ko 24 balls mein 36 runs chahiye jeetne ke liye."` | `timbre-v3.0` / `Shivani` / `hi-IN` | `wav` 16 kHz | **200** | `audio/wav` (`RIFF`) | `122,924` | `1729 ms` |

---

## 4. Warp (End-to-End Speech-to-Speech)

- Warp v2.0 is documented publicly as an end-to-end speech-to-speech model, **not verified** on this account and **not used** for Krikbuzz Live because Krikbuzz Live strictly requires deterministic backend grounding through the **Ask the Match** pipeline before generating speech (preventing hallucinated scores or stats).

---

## 5. V1 Architecture Decisions Based on Verified Capabilities

1. **Pipeline:** Browser Audio Capture → `POST /api/matches/[id]/voice` → Magic-byte/MIME/size/duration validation → optional `ffmpeg` WebM→WAV conversion → Gnani Prisma v3.0 STT (`indic-auto`) → **Existing Ask the Match pipeline** (deterministic ground truth + Evon where needed) → Gnani Timbre v3.0 TTS (`mp3` 24 kHz `64k`–`128k`, falling back gracefully to text if TTS fails) → ephemeral ownership-scoped audio cache for playback/replay.
2. **Auth & Error Handling:** Reuse `account-manager.ts` (`isConfiguredApiKey`, `resolveGnaniAccounts`, `canFailoverToFallback`) with `X-API-Key-ID` header for STT/TTS, `AbortController` timeouts (20s STT, 15s TTS), secret redaction, and zero raw audio logging.
3. **Billing / Usage Honesty:** Gnani REST STT/TTS responses do **not** return credit balances or dollar cost. We record `provider`, `model`, `request_status`, `latency_ms`, `audio_duration_ms` (where known/bounded), and `request_count` in `ai_usage_records` without fabricating credit figures.
