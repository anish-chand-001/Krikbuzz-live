# AI Ask the Match Agent — Implementation Specification

**Date:** 2026-12-26  
**Module:** `src/ai/agents/ask-the-match/`, `src/ai/shared/intelligence/scenario.ts`, `src/app/api/matches/[id]/ask/**`, `src/components/match/ai/ask-the-match/AskMatchPanel.tsx`

## 1. Multilingual Pipeline

1. Authenticate user (`requireAuthenticatedUser`), check CSRF origin, enforce `ai_ask` rate limit (20/min/user).
2. Validate conversation ownership (`userId` + `matchId`), soft-delete status (`deleted_at IS NULL`), expiry (`expires_at > now()`, HTTP `410 CONVERSATION_EXPIRED`), and cycle alignment (transparently creates a fresh thread after a match cycle reset so turns never cross cycles).
3. Sanitize untrusted input and screen for English, Romanized Hindi/Hinglish, and Devanagari prompt-injection patterns (`detectPromptInjection`).
4. Detect language, script (`latin`, `devanagari`, `mixed`), and response style (`english`, `devanagari_hindi`, `romanized_hindi`, `hinglish`), always honoring explicit user `preferredLanguage`.
5. Normalize transliteration noise & cricket abbreviations without mutating player/team names.
6. Resolve entities (players, teams, over number) and follow-up pronouns (fixed bare-`aur` false positive).
7. Classify into 46 typed intents including **`HYPOTHETICAL_SCENARIO`**.
8. Retrieve authoritative `MatchIntelligenceSnapshot` (and historical summary when asked about completed matches).
9. Compose deterministic, 100%-accurate grounded answer in the matching language/script (zero Gnani credits for factual/hypothetical intents).
10. Enrich analytical/tactical/open-ended queries via Gnani Evon, validating output for system leaks, unsupported numbers, and script compatibility (`isResponseScriptCompatible`). Fall back to verified deterministic output (`provider: 'deterministic'`) on any error.
11. Persist user + assistant turns, updated entity memory, rolling 24h expiry, atomic SQL `message_count + 2`, and backward-compatible `ai_ask_requests` audit record inside a single PostgreSQL transaction (`tx`).

## 2. Hypothetical Scenario Calculator

Pure deterministic calculator in `src/ai/shared/intelligence/scenario.ts`:
- Supports English, Hinglish, Romanized Hindi, and Devanagari (including Devanagari digits `०-९`).
- Example: `"Agar next over mein 15 runs aaye toh required run rate kya hoga?"` → calculates projected score, CRR, remaining runs/balls, new RRR, RRR delta, and `targetReached` flag.
- Clearly labeled `Hypothetical scenario (not official score)` in all 4 scripts with UI badge.
- Never mutates match state or writes hypothetical outcomes into database scoring tables.

## 3. Conversation CRUD & Isolation

- `POST /api/matches/[id]/ask` — submit question (creates or continues owned conversation).
- `GET /api/matches/[id]/ask/conversations` — list non-deleted, non-expired owned conversations.
- `POST /api/matches/[id]/ask/conversations` — explicitly create a conversation.
- `GET /api/matches/[id]/ask/conversations/[conversationId]?limit=30&before=<iso>` — newest-first cursor pagination returned chronologically so recent turns are never hidden.
- `PATCH /api/matches/[id]/ask/conversations/[conversationId]` — update `title` or `preferredLanguage`.
- `DELETE /api/matches/[id]/ask/conversations/[conversationId]` — soft delete (`deleted_at = now()`), preserving `ON DELETE RESTRICT` integrity.
- Every query filters strictly by `(user_id, match_id)` — cross-user access returns `404`.
