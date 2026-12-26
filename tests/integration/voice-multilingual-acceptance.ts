import dotenv from 'dotenv';
dotenv.config({ path: '.env.local', override: true });

const u = new URL(process.env.DATABASE_URL!);
if (u.hostname !== '127.0.0.1' || u.port !== '5433' || u.pathname !== '/krikbuzz_live_dev') {
  throw new Error(`REFUSING_NON_LOCAL_DB:${u.hostname}:${u.port}${u.pathname}`);
}

async function main() {
  const { db, closePool } = await import('@/database');
  const { users } = await import('@/database/schema');
  const { synthesizeGnaniSpeech } = await import('@/ai/gnani/voice-client');
  const { processVoiceQuestion } = await import('@/ai/agents/voice/voice.service');

  const rows = await db.select({ id: users.id }).from(users).limit(1);
  if (!rows[0]) throw new Error('No seeded user found in local DB');
  const fanId = rows[0].id;

  const cases = [
    { label: 'EN_SCORE', text: 'What is the current score?', lang: 'en-IN' as const, pref: 'english' as const },
    { label: 'EN_RRR', text: 'How many runs are required to win?', lang: 'en-IN' as const, pref: 'english' as const },
    { label: 'HI_OVERS', text: 'अभी कितने ओवर बाकी हैं?', lang: 'hi-IN' as const, pref: 'devanagari_hindi' as const },
    { label: 'HINGLISH_RUNS', text: 'Kitne run chahiye jeetne ke liye?', lang: 'hi-IN' as const, pref: 'hinglish' as const },
    { label: 'HINGLISH_KOHLI', text: 'Virat Kohli ka score kya hai?', lang: 'hi-IN' as const, pref: 'hinglish' as const },
  ];

  for (const c of cases) {
    const seed = await synthesizeGnaniSpeech({
      text: c.text,
      language: c.lang,
      container: 'wav',
      sampleRate: 16000,
    });
    const res = await processVoiceQuestion({
      matchIdentifier: 'demo',
      userId: fanId,
      audioBuffer: seed.audioBuffer,
      declaredMimeType: 'audio/wav',
      durationMs: 2500,
      preferredLanguage: c.pref,
      idempotencyKey: `acc-${c.label}-${Date.now()}`,
    });
    console.log(
      c.label,
      JSON.stringify({
        sttStatus: res.sttStatus,
        detectedLang: res.detectedLanguageCode,
        transcript: res.transcript,
        intent: res.intent,
        answer: res.answer,
        ttsStatus: res.ttsStatus,
        hasAudio: Boolean(res.audioUrl),
        sttMs: res.sttLatencyMs,
        ttsMs: res.ttsLatencyMs,
      })
    );
  }
  await closePool();
}

main().catch(err => {
  console.error('MULTILINGUAL_VOICE_FAILED:', err);
  process.exit(1);
});
