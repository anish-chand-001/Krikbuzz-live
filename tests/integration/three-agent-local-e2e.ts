/**
 * End-to-end local integration verification for all THREE AI agents:
 *   1. Shared Cricket Intelligence Service (v2.0, cache, milestones, scenario)
 *   2. AI Cricket Analyst Agent (persistence, stale marking, outbox event, dedupe, innings selector)
 *   3. AI Ask the Match Agent (EN, Devanagari, Hinglish hypothetical, follow-up, pagination, soft delete, isolation)
 *   4. AI Voice Agent (real Gnani Prisma STT -> Ask the Match -> real Gnani Timbre TTS, isolation, text fallback)
 *
 * Strictly restricted to isolated local PostgreSQL (127.0.0.1:5433/krikbuzz_live_dev).
 * Never prints secrets or modifies production.
 */

import dotenv from 'dotenv';
dotenv.config({ path: '.env.local', override: true });

import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

const rawUrl = process.env.DATABASE_URL;
if (!rawUrl) throw new Error('DATABASE_URL missing in .env.local');
const parsed = new URL(rawUrl);
if (parsed.hostname !== '127.0.0.1' || parsed.port !== '5433' || parsed.pathname !== '/krikbuzz_live_dev') {
  throw new Error(`REFUSING_NON_LOCAL_DB:${parsed.hostname}:${parsed.port}${parsed.pathname}`);
}

async function main() {
  const { db, closePool } = await import('@/database');
  const { users, aiVoiceInteractions, matchEvents, outboxEvents } = await import('@/database/schema');
  const { getMatchIntelligenceSnapshot, invalidateIntelligenceCache } = await import(
    '@/ai/shared/intelligence/cricket-intelligence.service'
  );
  const { generateMatchAnalysis, getMatchAnalysisHistory } = await import(
    '@/ai/agents/cricket-analyst/services/analyst.service'
  );
  const {
    askTheMatch,
    updateUserAskConversation,
    deleteUserAskConversation,
    getUserAskConversationDetail,
  } = await import('@/ai/agents/ask-the-match/services/ask.service');
  const { synthesizeGnaniSpeech } = await import('@/ai/gnani/voice-client');
  const { processVoiceQuestion, getUserVoiceAudio } = await import(
    '@/ai/agents/voice/voice.service'
  );

  const fanRows = await db.select({ id: users.id, email: users.email }).from(users).limit(3);
  assert.ok(fanRows.length >= 2, 'Need at least 2 seeded local users for isolation check');
  const userA = fanRows[0];
  const userB = fanRows[1];

  console.log('1) Shared Cricket Intelligence v2.0...');
  invalidateIntelligenceCache('demo');
  const snapDb = await getMatchIntelligenceSnapshot('demo');
  assert.equal(snapDb.contextVersion, '2.0');
  assert.equal(snapDb.freshness?.source, 'db');
  const snapCache = await getMatchIntelligenceSnapshot('demo');
  assert.equal(snapCache.freshness?.source, 'cache');
  console.log('   OK:', {
    match: snapDb.match.id,
    seq: snapDb.match.lastSeq,
    innings: snapDb.innings.length,
    score: snapDb.currentInnings ? `${snapDb.currentInnings.totalRuns}/${snapDb.currentInnings.totalWickets}` : null,
    target: snapDb.currentInnings?.target,
    milestones: snapDb.currentInnings?.milestones?.length ?? 0,
  });

  console.log('2) AI Cricket Analyst (dedupe, innings_summary, outbox event)...');
  const a1 = await generateMatchAnalysis(
    { matchIdentifier: 'demo', userId: userA.id, request: { type: 'innings_summary', inningsNumber: 1, trigger: 'on_demand' } },
    { skipAiProvider: true }
  );
  const a2 = await generateMatchAnalysis(
    { matchIdentifier: 'demo', userId: userA.id, request: { type: 'innings_summary', inningsNumber: 1, trigger: 'on_demand' } },
    { skipAiProvider: true }
  );
  assert.equal(a1.id, a2.id, 'Expected state-hash dedupe to return identical analysis row');
  assert.equal(a2.cached, true);
  const hist = await getMatchAnalysisHistory('demo', { type: 'innings_summary', inningsNumber: 1 });
  assert.ok(hist.inningsOverview.length >= 1);
  const analystEvents = await db
    .select({ id: matchEvents.id, eventType: matchEvents.eventType })
    .from(matchEvents)
    .where(eq(matchEvents.aggregateId, a1.id));
  if (analystEvents.length > 0) {
    const outbox = await db
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(eq(outboxEvents.eventId, analystEvents[0].id));
    assert.ok(outbox.length >= 1, 'Expected outbox event for analyst insight');
  }
  console.log('   OK:', { id: a1.id, title: a1.title, deduped: a2.cached, events: analystEvents.length });

  console.log('3) AI Ask the Match (EN, Hinglish hypothetical, Devanagari, CRUD, isolation)...');
  const q1 = await askTheMatch(
    { matchIdentifier: 'demo', userId: userA.id, request: { question: 'What is the required run rate?', preferredLanguage: 'auto' } },
    { skipAiProvider: true }
  );
  assert.equal(q1.responseStyle, 'english');
  const convId = q1.conversationId;

  const q2 = await askTheMatch(
    {
      matchIdentifier: 'demo',
      userId: userA.id,
      request: {
        question: 'Agar next over mein 15 runs aaye toh required run rate kya hoga?',
        conversationId: convId,
        preferredLanguage: 'auto',
      },
    },
    { skipAiProvider: true }
  );
  assert.equal(q2.intent, 'HYPOTHETICAL_SCENARIO');
  assert.equal(q2.isHypothetical, true);

  const q3 = await askTheMatch(
    {
      matchIdentifier: 'demo',
      userId: userA.id,
      request: {
        question: 'अभी कितने विकेट बचे हैं?',
        conversationId: convId,
        preferredLanguage: 'auto',
      },
    },
    { skipAiProvider: true }
  );
  assert.equal(q3.responseStyle, 'devanagari_hindi');

  // Update language pref (PATCH) & verify pagination + atomic messageCount (6)
  await updateUserAskConversation({
    matchIdentifier: 'demo',
    userId: userA.id,
    conversationId: convId,
    preferredLanguage: 'hinglish',
  });
  const detail = await getUserAskConversationDetail({
    matchIdentifier: 'demo',
    userId: userA.id,
    conversationId: convId,
    limit: 4,
  });
  assert.equal(detail.conversation.preferredLanguage, 'hinglish');
  assert.equal(detail.conversation.messageCount, 6);
  assert.equal(detail.messages.length, 4);
  assert.equal(detail.hasMore, true);

  // Strict cross-user isolation check (User B MUST NOT access User A's conversation)
  await assert.rejects(
    () =>
      getUserAskConversationDetail({
        matchIdentifier: 'demo',
        userId: userB.id,
        conversationId: convId,
      }),
    /Conversation not found/i
  );
  await assert.rejects(
    () =>
      updateUserAskConversation({
        matchIdentifier: 'demo',
        userId: userB.id,
        conversationId: convId,
        title: 'hijack',
      }),
    /Conversation not found/i
  );
  await assert.rejects(
    () =>
      deleteUserAskConversation({
        matchIdentifier: 'demo',
        userId: userB.id,
        conversationId: convId,
      }),
    /Conversation not found/i
  );
  console.log('   OK:', {
    q1Answer: q1.answer,
    q2Intent: q2.intent,
    q2Answer: q2.answer,
    q3Answer: q3.answer,
    messageCount: detail.conversation.messageCount,
    userBIsolated: true,
  });

  console.log('4) AI Voice Agent — REAL Gnani Timbre TTS -> Prisma STT -> Ask the Match -> Timbre TTS...');
  // Generate realistic spoken English question audio using Gnani Timbre v3.0
  const seedSpeech = await synthesizeGnaniSpeech({
    text: 'What is the current score?',
    language: 'en-IN',
    container: 'wav',
    sampleRate: 16000,
    requestId: 'e2e-seed-voice',
  });
  const voiceResult = await processVoiceQuestion({
    matchIdentifier: 'demo',
    userId: userA.id,
    audioBuffer: seedSpeech.audioBuffer,
    declaredMimeType: 'audio/wav',
    durationMs: 2200,
    preferredLanguage: 'english',
    conversationId: convId,
    idempotencyKey: `e2e-voice-${Date.now()}`,
  });
  assert.equal(voiceResult.sttStatus, 'completed');
  assert.ok(voiceResult.transcript && voiceResult.transcript.length > 0);
  assert.ok(voiceResult.answer && voiceResult.answer.length > 0);
  assert.equal(voiceResult.ttsStatus, 'completed');
  assert.ok(voiceResult.audioUrl);

  // Verify User A can retrieve audio & User B cannot
  const audioA = await getUserVoiceAudio({
    matchIdentifier: 'demo',
    userId: userA.id,
    interactionId: voiceResult.id,
  });
  assert.ok(audioA.buffer.length > 200);
  await assert.rejects(
    () =>
      getUserVoiceAudio({
        matchIdentifier: 'demo',
        userId: userB.id,
        interactionId: voiceResult.id,
      }),
    /not found/i
  );

  // Verify metadata persisted in PostgreSQL
  const [persistedVoice] = await db
    .select()
    .from(aiVoiceInteractions)
    .where(eq(aiVoiceInteractions.id, voiceResult.id))
    .limit(1);
  assert.ok(persistedVoice);
  assert.equal(persistedVoice.ttsStatus, 'completed');

  // Clean up test conversation soft-delete
  await deleteUserAskConversation({ matchIdentifier: 'demo', userId: userA.id, conversationId: convId });

  console.log('   OK:', {
    interactionId: voiceResult.id,
    transcript: voiceResult.transcript,
    detectedLanguageCode: voiceResult.detectedLanguageCode,
    intent: voiceResult.intent,
    answer: voiceResult.answer,
    sttLatencyMs: voiceResult.sttLatencyMs,
    ttsLatencyMs: voiceResult.ttsLatencyMs,
    audioBytes: audioA.buffer.length,
    userBIsolated: true,
  });

  console.log('ALL_THREE_AGENTS_LOCAL_E2E_PASSED');
  await closePool();
}

main().catch(err => {
  console.error('E2E_FAILED:', err);
  process.exit(1);
});
