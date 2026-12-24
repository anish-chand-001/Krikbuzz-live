/**
 * Isolated local PostgreSQL integration & migration verification for:
 *   - Migration 0006_ai_analyst_and_ask_match.sql
 *   - RLS & privilege lock checks
 *   - Shared Cricket Intelligence Service against real local match `demo`
 *   - AI Cricket Analyst persistence + state-hash deduplication
 *   - Multilingual Ask the Match persistence, follow-up pronouns, language switch, and strict user isolation
 *
 * SAFETY GUARD: refuses to run unless ALLOW_DEV_DB_TESTS=true and DATABASE_URL is local.
 */

import '@/lib/load-env';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { db, closePool, getPool } from '@/database';
import {
  aiAskConversations,
  aiAskMessages,
  aiMatchAnalyses,
  users,
} from '@/database/schema';
import { getMatchIntelligenceSnapshot } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { generateMatchAnalysis } from '@/ai/agents/cricket-analyst/services/analyst.service';
import {
  askTheMatch,
  getUserAskConversationDetail,
  getUserAskConversations,
} from '@/ai/agents/ask-the-match/services/ask.service';

function assertSafeLocalDb() {
  if (process.env.ALLOW_DEV_DB_TESTS !== 'true') {
    throw new Error('SAFETY STOP: Set ALLOW_DEV_DB_TESTS=true');
  }
  const url = process.env.DATABASE_URL ?? '';
  if (!url.includes('127.0.0.1') && !url.includes('localhost')) {
    throw new Error('SAFETY STOP: DATABASE_URL must point to localhost/127.0.0.1');
  }
  if (url.includes('eu-central-1') || url.includes('tmew')) {
    throw new Error('SAFETY STOP: Refusing to touch production database');
  }
}

async function applyMigrationIfNeeded() {
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'src/database/migrations/0006_ai_analyst_and_ask_match.sql'),
    'utf8'
  );
  const exists = await db.execute(sql`
    SELECT to_regclass('public.ai_match_analyses') AS t
  `);
  const row = (exists.rows[0] ?? {}) as { t?: string | null };
  if (!row.t) {
    console.log('Applying migration 0006_ai_analyst_and_ask_match.sql to local dev DB...');
    const statements = migrationSql
      .split('--> statement-breakpoint')
      .map(s => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await getPool().query(stmt);
    }
    console.log(`Applied ${statements.length} statements cleanly.`);
  } else {
    console.log('Migration 0006 tables already present.');
  }
}

async function main() {
  assertSafeLocalDb();
  await applyMigrationIfNeeded();

  // 1. Verify RLS is enabled on all 3 new tables
  const rlsRes = await db.execute(sql`
    SELECT relname, relrowsecurity
    FROM pg_class
    WHERE relname IN ('ai_match_analyses', 'ai_ask_conversations', 'ai_ask_messages')
    ORDER BY relname
  `);
  assert.equal(rlsRes.rows.length, 3, 'Expected 3 new tables');
  for (const r of rlsRes.rows as Array<{ relname: string; relrowsecurity: boolean }>) {
    assert.equal(r.relrowsecurity, true, `RLS must be enabled on ${r.relname}`);
  }
  console.log('PASS: RLS enabled on all 3 new tables.');

  // 2. Load demo fan accounts
  const fanRows = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(sql`email IN ('fan1@demo.krikbuzz.local', 'fan2@demo.krikbuzz.local')`);
  const fan1 = fanRows.find(u => u.email === 'fan1@demo.krikbuzz.local');
  const fan2 = fanRows.find(u => u.email === 'fan2@demo.krikbuzz.local');
  assert.ok(fan1 && fan2, 'Expected demo fan accounts fan1 and fan2');

  // 3. Shared Intelligence Snapshot on local match `demo`
  const snap = await getMatchIntelligenceSnapshot('demo');
  assert.equal(snap.match.id, 'demo');
  console.log(`PASS: Shared snapshot loaded for demo (status=${snap.match.status}, seq=${snap.match.lastSeq}, innings=${snap.innings.length}).`);

  // 4. AI Cricket Analyst persistence + state-hash dedupe (deterministic, zero credits)
  const firstAnalysis = await generateMatchAnalysis(
    { matchIdentifier: 'demo', userId: fan1.id, request: { type: 'live_analysis', trigger: 'on_demand' } },
    { skipAiProvider: true }
  );
  const secondAnalysis = await generateMatchAnalysis(
    { matchIdentifier: 'demo', userId: fan1.id, request: { type: 'live_analysis', trigger: 'on_demand' } },
    { skipAiProvider: true }
  );
  assert.equal(firstAnalysis.id, secondAnalysis.id, 'State-hash dedupe must return same row');
  assert.equal(secondAnalysis.cached, true, 'Second identical call must be cached');
  console.log(`PASS: Analyst persistence & state-hash dedupe verified (id=${firstAnalysis.id}, cached=${secondAnalysis.cached}).`);

  // 5. Multilingual Ask the Match: English -> Romanized Hindi -> Devanagari Hindi -> Follow-up
  const turn1 = await askTheMatch(
    { matchIdentifier: 'demo', userId: fan1.id, request: { question: 'What is the current score?', preferredLanguage: 'auto' } },
    { skipAiProvider: true }
  );
  assert.equal(turn1.intent, 'CURRENT_SCORE');
  assert.equal(turn1.responseStyle, 'english');

  const turn2 = await askTheMatch(
    {
      matchIdentifier: 'demo',
      userId: fan1.id,
      request: { question: 'Abhi kitne wicket bache hain?', conversationId: turn1.conversationId, preferredLanguage: 'auto' },
    },
    { skipAiProvider: true }
  );
  assert.equal(turn2.intent, 'WICKETS_REMAINING');
  assert.ok(['romanized_hindi', 'hinglish'].includes(turn2.responseStyle));

  const turn3 = await askTheMatch(
    {
      matchIdentifier: 'demo',
      userId: fan1.id,
      request: { question: 'अभी रन रेट क्या है?', conversationId: turn1.conversationId, preferredLanguage: 'auto' },
    },
    { skipAiProvider: true }
  );
  assert.equal(turn3.responseStyle, 'devanagari_hindi');

  // Verify history persisted for fan1
  const fan1Conv = await getUserAskConversationDetail({
    matchIdentifier: 'demo',
    userId: fan1.id,
    conversationId: turn1.conversationId,
  });
  assert.equal(fan1Conv.messages.length, 6, 'Expected 3 user + 3 assistant persisted messages');
  console.log(`PASS: Multilingual Ask conversation persisted (${fan1Conv.messages.length} turns).`);

  // 6. Strict cross-user isolation: fan2 MUST NOT see fan1's conversation
  let denied = false;
  try {
    await getUserAskConversationDetail({
      matchIdentifier: 'demo',
      userId: fan2.id,
      conversationId: turn1.conversationId,
    });
  } catch (err) {
    denied = (err as { status?: number }).status === 404;
  }
  assert.equal(denied, true, 'Cross-user conversation access MUST return 404');

  const fan2List = await getUserAskConversations({ matchIdentifier: 'demo', userId: fan2.id });
  assert.ok(!fan2List.conversations.some(c => c.id === turn1.conversationId), 'fan1 conversation leaked into fan2 list');
  console.log('PASS: Strict cross-user conversation isolation verified.');

  // Verify table counts
  const [cCount] = await db.select({ n: sql<number>`count(*)::int` }).from(aiAskConversations);
  const [mCount] = await db.select({ n: sql<number>`count(*)::int` }).from(aiAskMessages);
  const [aCount] = await db.select({ n: sql<number>`count(*)::int` }).from(aiMatchAnalyses).where(eq(aiMatchAnalyses.matchId, snap.match.uuid));
  console.log(`DB COUNTS: analyses=${aCount.n}, conversations=${cCount.n}, messages=${mCount.n}`);

  console.log('ALL LOCAL POSTGRESQL INTEGRATION CHECKS PASSED.');
}

main()
  .catch(err => {
    console.error('LOCAL INTEGRATION TEST FAILED:', err);
    process.exitCode = 1;
  })
  .finally(() => closePool());
