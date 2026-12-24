import '@/lib/load-env';
import { GnaniProvider } from '@/ai/providers/gnani-provider';
import { AiExecutor } from '@/ai/core/ai.executor';
import { generateGroundedCommentary } from '@/ai/agents/commentary/agent';
import type { CommentaryMatchContext } from '@/ai/context/match-context.service';

/** Controlled provider-only smoke test. Uses a recorded canonical fixture, never writes DB rows. */
async function main() {
  const context: CommentaryMatchContext = {
    match: { id: 'smoke-fixture', format: 't20', status: 'live', cycleNumber: 1 },
    event: { deliveryId: 'fixture-delivery', sequence: 106, over: 4, deliveryNumber: 2, legalBallInOver: 2,
      batter: 'Asha Rao', bowler: 'Mina Das', batterRuns: 4, totalRuns: 4,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penaltyRuns: 0 }, legal: true, wicket: null },
    innings: { number: 1, status: 'in_progress', score: 36, wickets: 1, legalBalls: 20, overs: '3.2', runRate: 10.8,
      target: null, runsRequired: null, ballsRemaining: null, requiredRunRate: null },
    batter: { runs: 16, balls: 9, fours: 2, sixes: 0, strikeRate: 177.78 },
    bowler: { wickets: 1, runsConceded: 18, legalBalls: 14, economy: 7.71 }, recent: [],
  };
  const executor = new AiExecutor({ provider: new GnaniProvider(), timeoutMs: 5_500, maxConcurrent: 1 });
  const result = await generateGroundedCommentary(context, 'controlled-commentary-smoke', request => executor.execute(request));
  const generated = result.generation;
  process.stdout.write(JSON.stringify({
    result: 'passed', provider: generated.provider, model: generated.model,
    accountLabel: generated.accountLabel, latencyMs: generated.latencyMs,
    usage: generated.usage, promptVersion: 'commentary.v1', commentary: result.output.commentary,
    fixtureOnly: true, persisted: false,
  }) + '\n');
}

main().catch(error => {
  process.stderr.write(`AI commentary provider smoke failed: ${error instanceof Error ? error.message : 'unknown error'}\n`);
  process.exitCode = 1;
});
