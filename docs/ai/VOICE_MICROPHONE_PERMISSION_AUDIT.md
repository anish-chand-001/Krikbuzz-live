# Voice Assistant — Microphone Permission Audit

**Date:** 2026-12-26  
**Scope:** Root-cause audit of `Microphone permission was denied. Enable microphone access in browser settings or use the text box below.` in Krikbuzz Live's AI Voice Assistant.

---

## 1. Exact Root Cause Found

### Root Cause #1 (CRITICAL — Blocks All Browsers Immediately): `Permissions-Policy: microphone=()`
In [`next.config.js`](../../next.config.js) lines 43–55, every HTTP response includes:
```http
Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()
```
Because `microphone=()` denies microphone access **to the application's own origin (`self`)**, Chrome, Edge, Safari, and Firefox unconditionally reject `navigator.mediaDevices.getUserMedia({ audio: true })` with `DOMException: NotAllowedError` ("Permission denied") **without ever displaying the native browser permission prompt** — even on `http://localhost:3000`, HTTPS origins, and even when site settings appear allowed.

**Fix:** Change `microphone=()` to `microphone=(self)` so only Krikbuzz Live's own origin may request microphone access (still blocking third-party iframes/scripts).

### Secondary Gaps Identified

| # | Location | Issue | Fix |
|---|---|---|---|
| 2 | `next.config.js` CSP | No explicit `media-src` directive (falls back to `default-src 'self'`, which can block `blob:` audio playback in strict browsers). | Add `media-src 'self' blob:` (preserving all other CSP directives untouched). |
| 3 | `VoiceAssistantPanel.tsx` | No pre-permission **Enable Voice** modal before calling `getUserMedia()`. | Add a small, accessible, theme-matched **Enable Voice** dialog with **Continue**, **Not now**, privacy note, focus trap, and Escape close. |
| 4 | `VoiceAssistantPanel.tsx` | No explicit permission state machine (`unsupported`, `unknown`, `prompt`, `requesting`, `granted`, `denied`, `error`) or `navigator.permissions.query({ name: 'microphone' })` listener. | Implement `src/components/match/ai/voice/voice-media.ts` encapsulating capability checks, Permissions API observation (with Safari fallback), error classification, and MIME negotiation. |
| 5 | `VoiceAssistantPanel.tsx` | Collapsed all `NotAllowedError` cases into one generic text line with no recovery instructions for Chrome desktop, mobile Chrome, or Safari, and treated `NotFoundError` / `NotReadableError` / `AbortError` generically. | Classify `DOMException` accurately: denied/blocked (with browser-specific site settings guide), dismissed (recoverable retry), no mic (`NotFoundError`), busy mic (`NotReadableError`), insecure context (`!window.isSecureContext`), unsupported browser. |
| 6 | `VoiceAssistantPanel.tsx` | Missing `MediaRecorder.onerror` handler, missing `audio/mp4;codecs=mp4a.40.2` candidate, missing `inFlightRef` double-submit lock, and no stream-release check on unmount while `getUserMedia` is pending. | Harden full `MediaRecorder` lifecycle with immediate unmount cancellation, `onerror`, safe Blob validation, guaranteed `track.stop()`, and duplicate-submission lock. |
| 7 | `VoiceAssistantPanel.tsx` / `voice` API | Single monolithic status message (`"Transcribing, checking live stats, and generating reply…"`) during `POST /voice` instead of real backend stage progression. | Support optional NDJSON streaming (`Accept: application/x-ndjson`) on `POST /api/matches/[id]/voice` while preserving standard JSON response for backward compatibility, so the UI shows real backend stages (**Transcribing your question...** → **Preparing your match answer...** → **Preparing voice response...**) with zero artificial delays. |

---

## 2. Diagnostic Checklist Against Part 1 Questions

1. **Is `getUserMedia()` being called correctly?** Yes — `{ audio: true }`.
2. **Is it called after a genuine user interaction?** Yes — previously from button click; now from **Continue** in the Enable Voice modal or **Tap to Speak** when already granted.
3. **Is it called automatically on mount?** No — only capability + read-only `navigator.permissions.query` runs on mount.
4. **Does it check `navigator.mediaDevices`?** Yes — strengthened to also verify `window.isSecureContext` and `typeof navigator.mediaDevices?.getUserMedia === 'function'`.
5. **Is the browser context secure?** `http://localhost:3000` is a secure context; LAN HTTP IPs are not (explicitly detected and explained).
6. **Site/iframe Permissions Policy?** **YES — `next.config.js` was sending `Permissions-Policy: microphone=()` on every route!**
7. **Is `MediaRecorder` MIME type supported?** Candidate list widened to include `audio/webm;codecs=opus`, `audio/webm`, `audio/ogg;codecs=opus`, `audio/mp4;codecs=mp4a.40.2`, `audio/mp4`, with safe fallback when `isTypeSupported` returns false.
8. **Backend defect?** No — `POST /api/matches/[id]/voice`, `audio-validation.ts`, `voice.service.ts`, Gnani Prisma v3.0 STT, Ask the Match, and Gnani Timbre v3.0 TTS were already verified working end-to-end against real Gnani and isolated local PostgreSQL (`127.0.0.1:5433/krikbuzz_live_dev`).

---

## 3. Production Safety Note

- Only `microphone=()` → `microphone=(self)` and `media-src 'self' blob:` are updated in `next.config.js`; all other security headers (`frame-ancestors 'none'`, `HSTS`, `nosniff`, `Referrer-Policy`, `camera=()`, `geolocation=()`, etc.) remain locked down.
- No database migrations, no `.env` changes, no production calls, and no modifications to Commentary, Analyst, Ask the Match, cricket engine, or WebSocket infrastructure.
