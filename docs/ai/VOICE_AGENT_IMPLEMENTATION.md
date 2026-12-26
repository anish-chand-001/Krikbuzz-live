# AI Voice Agent — Implementation Specification

**Date:** 2026-12-26  
**Module:** `src/ai/gnani/voice-client.ts`, `src/ai/agents/voice/`, `src/app/api/matches/[id]/voice/**`, `src/components/match/ai/voice/VoiceAssistantPanel.tsx`

## 1. Reuse of Ask the Match

Voice has **zero** duplicate cricket QA logic. Every transcribed or edited voice question routes directly through `askTheMatch()`, inheriting multilingual detection, deterministic grounding, hypothetical scenario calculation, prompt-injection defense, conversation persistence, and strict user isolation.

## 2. Verified Gnani Voice Pipeline

1. Browser records audio via real `MediaRecorder` (`audio/webm;codecs=opus`, `audio/ogg;codecs=opus`, or `audio/mp4`; max 30s).
2. `POST /api/matches/[id]/voice` validates auth, CSRF, per-user (`12/min`) & per-IP (`20/min`) rate limits, content length (`<= 5 MB`), MIME allowlist, and actual binary **magic-byte signature** (`RIFF/WAVE`, `OggS`, `fLaC`, `ID3`/MPEG sync, `ADTS`, `ftyp`, EBML `WebM`).
3. WebM uploads are safely transcoded to 16 kHz mono WAV via `ffmpeg` (`execFile` array args — zero shell interpolation; temp directory removed in `finally`).
4. **Gnani Prisma v3.0 STT** (`POST https://api.vachana.ai/stt/v3`, `X-API-Key-ID`, `language_code: indic-auto | en-IN | hi-IN`).
5. Empty transcript returns `422 EMPTY_TRANSCRIPT`; mid-flight cancellation aborts before calling Ask/TTS.
6. Transcript enters `askTheMatch()`.
7. **Gnani Timbre v3.0 TTS** (`POST https://api.vachana.ai/api/v1/tts/inference`, `X-API-Key-ID`, voice `Shivani`, `mp3` 24 kHz `64k`, serialized 1 req/s slot guard matching documented free/PAYG rate limit).
8. Generated audio is cached ephemerally in memory (TTL 10 min, max 100 entries / 40 MB) keyed by `interactionId` and strictly verified against owning `userId` on `GET /voice/[id]/audio`. Raw user audio is **never** stored in PostgreSQL or written to logs.
9. **Independent TTS fallback:** if TTS fails after STT/Ask succeed, the grounded text answer is returned with `status: 'partial_text_only'`, `ttsStatus: 'failed'`, and `textFallback: true`. Users can click **Generate Speech** (`POST /voice/[id]/retry-tts`) to retry TTS *without* re-running Ask or STT.
10. **Transcript editing:** `POST /voice/transcript` submits user-corrected transcripts straight to Ask + TTS without re-uploading audio.

## 3. API Contracts

- `GET /api/matches/[id]/voice?limit=20` — user-scoped voice interaction history.
- `POST /api/matches/[id]/voice` — multipart audio upload → STT → Ask → TTS.
- `POST /api/matches/[id]/voice/transcript` — edited transcript or text fallback → Ask → TTS.
- `GET /api/matches/[id]/voice/[interactionId]` — user-scoped interaction detail.
- `GET /api/matches/[id]/voice/[interactionId]/audio` — private TTS audio stream (`404` for other users, `410` after ephemeral TTL expiry, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`).
- `POST /api/matches/[id]/voice/[interactionId]/cancel` — cancel interaction & purge cached audio.
- `POST /api/matches/[id]/voice/[interactionId]/retry-tts` — retry TTS only.

## 4. Database Persistence (`ai_voice_interactions`)

Metadata-only table added via additive migration `0007_ai_three_agent_hardening.sql` with:
- Ownership & referential integrity (`ON DELETE RESTRICT`, composite `(cycle_id, match_id)` FK).
- Idempotency key `UNIQUE(user_id, idempotency_key)`.
- Non-negative size/latency/sequence `CHECK` constraints and status/source `CHECK` constraints.
- Deny-by-default RLS and `REVOKE ALL FROM PUBLIC, anon, authenticated`.
