/**
 * Controlled, credit-minimal real Gnani Evon (evon-v3.5) verification script.
 * Runs ONLY 5 compact requests total:
 *   1. AI Cricket Analyst (English structured JSON)
 *   2. Ask the Match (English)
 *   3. Ask the Match (Devanagari Hindi)
 *   4. Ask the Match (Romanized Hindi)
 *   5. Ask the Match (Mixed Hindi-English)
 *
 * Never prints secrets or API keys.
 */

import '@/lib/load-env';
import { GnaniProvider } from '@/ai/providers/gnani-provider';
import { AiExecutor } from '@/ai/core/ai.executor';
import { getMatchIntelligenceSnapshot } from '@/ai/shared/intelligence/cricket-intelligence.service';
import { buildDeterministicAnalysis } from '@/ai/agents/cricket-analyst/analysis/deterministic-analyzer';
import { ANALYST_SYSTEM_PROMPT, buildAnalystUserPrompt } from '@/ai/agents/cricket-analyst/prompts/analyst.prompts';
import { parseAnalystLlmOutput } from '@/ai/agents/cricket-analyst/schemas/analyst.schema';
import { validateAnalystGrounding } from '@/ai/agents/cricket-analyst/services/analyst.service';
import { ASK_SYSTEM_PROMPT, buildAskUserPrompt } from '@/ai/agents/ask-the-match/prompts/ask.prompts';
import { parseAskLlmOutput } from '@/ai/agents/ask-the-match/schemas/ask.schema';
import { validateAskOutput } from '@/ai/agents/ask-the-match/guardrails/ask-grounding';
import { classifyAskIntent } from '@/ai/agents/ask-the-match/intent/classifier';
import { composeDeterministicAnswer } from '@/ai/agents/ask-the-match/services/answer-composer';
import { closePool } from '@/database';

async function main() {
  const provider = new GnaniProvider();
  const executor = new AiExecutor({ provider, timeoutMs: 12_000, maxConcurrent: 1 });
  const snapshot = await getMatchIntelligenceSnapshot('demo', undefined, { includeCommentary: false });
  const inn = snapshot.currentInnings;

  console.log(`Snapshot: match=${snapshot.match.id} seq=${snapshot.match.lastSeq} score=${inn?.totalRuns ?? 0}/${inn?.totalWickets ?? 0} ov=${inn?.overs ?? '0.0'}`);

  const compactContext = {
    match: { name: snapshot.match.name, format: snapshot.match.format, status: snapshot.match.status },
    innings: inn
      ? {
          score: `${inn.totalRuns}/${inn.totalWickets}`,
          overs: inn.overs,
          runRate: inn.runRate,
          target: inn.target,
          runsRemaining: inn.runsRemaining,
          ballsRemaining: inn.ballsRemaining,
          requiredRunRate: inn.requiredRunRate,
          wicketsRemaining: inn.wicketsRemaining,
          topScorers: inn.topScorers.map(b => ({ name: b.name, runs: b.runs, balls: b.balls })),
        }
      : null,
  };

  // 1. Controlled Analyst call
  const baseline = buildDeterministicAnalysis(snapshot, 'live_analysis');
  const aRes = await executor.execute({
    systemPrompt: ANALYST_SYSTEM_PROMPT,
    prompt: buildAnalystUserPrompt({ analysisType: 'live_analysis', compactContext, baseline }),
    requestId: `smoke-analyst-${Date.now()}`,
    maxTokens: 1400,
    temperature: 0.2,
    reasoningEffort: 'none',
    responseFormat: 'json_object',
  });
  let aParsedOk = false;
  let aGroundOk = false;
  let aReason = '';
  try {
    const parsed = parseAnalystLlmOutput(aRes.text);
    aParsedOk = true;
    const g = validateAnalystGrounding(parsed, compactContext, baseline);
    aGroundOk = g.valid;
    aReason = g.reason ?? '';
  } catch (e) {
    aReason = e instanceof Error ? e.message : 'parse_error';
  }
  console.log(JSON.stringify({
    test: 'analyst_live',
    model: aRes.model,
    latencyMs: aRes.latencyMs,
    tokens: aRes.usage,
    parsedOk: aParsedOk,
    groundingOk: aGroundOk,
    note: aReason || 'ok',
  }));

  // 2-3. Controlled re-test ONLY for the 2 prompts updated (credit protection)
  const cases = process.env.SMOKE_RETEST_ONLY === 'true'
    ? [
        { label: 'ask_roman', question: 'Abhi match ki situation short mein batao.' },
        { label: 'ask_mixed', question: 'Current match situation aur pressure kya lag raha hai?' },
      ]
    : [
        { label: 'ask_en', question: 'Summarize the match situation briefly.' },
        { label: 'ask_deva', question: 'अभी मैच की स्थिति संक्षेप में बताएं।' },
        { label: 'ask_roman', question: 'Abhi match ki situation short mein batao.' },
        { label: 'ask_mixed', question: 'Current match situation aur pressure kya lag raha hai?' },
      ];

  for (const c of cases) {
    const classified = classifyAskIntent({ question: c.question, snapshot });
    const composed = composeDeterministicAnswer({ classified, snapshot });
    const res = await executor.execute({
      systemPrompt: ASK_SYSTEM_PROMPT,
      prompt: buildAskUserPrompt({
        responseStyle: classified.responseStyle,
        intent: classified.intent,
        originalQuestion: classified.originalText,
        normalizedQuestion: classified.normalizedText,
        deterministicFacts: composed.facts,
        compactContext,
        recentHistory: [],
      }),
      requestId: `smoke-${c.label}-${Date.now()}`,
      maxTokens: 400,
      temperature: 0.2,
      reasoningEffort: 'none',
      responseFormat: 'json_object',
    });
    let ok = false;
    let reason = '';
    let answerPreview = '';
    try {
      const parsed = parseAskLlmOutput(res.text);
      answerPreview = parsed.answer.slice(0, 140);
      const v = validateAskOutput({
        output: parsed,
        responseStyle: classified.responseStyle,
        deterministicFacts: composed.facts,
        compactContext,
      });
      ok = v.valid;
      reason = v.reason ?? 'ok';
    } catch (e) {
      reason = e instanceof Error ? e.message : 'parse_error';
    }
    console.log(JSON.stringify({
      test: c.label,
      responseStyle: classified.responseStyle,
      model: res.model,
      latencyMs: res.latencyMs,
      tokens: res.usage,
      groundingOk: ok,
      note: reason,
      answerPreview,
    }));
  }
}

main()
  .catch(err => {
    console.error('SMOKE FAILED:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => closePool());
