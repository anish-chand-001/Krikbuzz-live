import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db, type DbClient, type DbTx } from '@/database';
import {
  demoSessions,
  innings,
  matchCycles,
  matches,
  type DemoSession,
} from '@/database/schema';
import { formatOversDisplay } from '@/cricket/engine/matchLifecycle';
import { getFormatConfig, T20_FORMAT } from '@/cricket/domain/FormatConfig';
import { DEFAULT_SIMULATOR_INTERVAL_MS } from '@/cricket/simulator/config';
import { ACTIVE_DEMO_STATUSES } from './demo-session.lifecycle';
import type { DemoSessionStatus, DemoSessionView } from './demo-session.schemas';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Serialize lifecycle transitions per demo slot using a PostgreSQL transaction-scoped advisory lock.
 * Guarantees two concurrent Start/Stop/Restart requests cannot interleave or race.
 */
export async function acquireDemoSlotLock(tx: DbTx, demoSlot: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`krikbuzz_demo_slot:${demoSlot}`}))`);
}

export async function findActiveDemoSession(
  tx: DbClient | DbTx,
  demoSlot: string
): Promise<DemoSession | null> {
  const [row] = await tx
    .select()
    .from(demoSessions)
    .where(
      and(
        eq(demoSessions.demoSlot, demoSlot),
        inArray(demoSessions.status, [...ACTIVE_DEMO_STATUSES])
      )
    )
    .orderBy(desc(demoSessions.createdAt))
    .limit(1);
  return row ?? null;
}

export async function findSessionByIdempotencyKey(
  tx: DbClient | DbTx,
  startedBy: string,
  idempotencyKey: string
): Promise<DemoSession | null> {
  const [row] = await tx
    .select()
    .from(demoSessions)
    .where(
      and(
        eq(demoSessions.startedBy, startedBy),
        eq(demoSessions.idempotencyKey, idempotencyKey)
      )
    )
    .limit(1);
  return row ?? null;
}

export async function findEligibleDemoMatch(
  tx: DbClient | DbTx,
  matchIdentifier?: string
) {
  if (matchIdentifier) {
    const filter = UUID_REGEX.test(matchIdentifier)
      ? or(eq(matches.id, matchIdentifier), eq(matches.publicId, matchIdentifier))
      : eq(matches.publicId, matchIdentifier);
    const [row] = await tx.select().from(matches).where(filter).limit(1);
    return row ?? null;
  }
  const [row] = await tx
    .select()
    .from(matches)
    .where(and(eq(matches.source, 'simulator'), eq(matches.isDemo, true)))
    .orderBy(desc(matches.updatedAt))
    .limit(1);
  return row ?? null;
}

export async function getNextDemoSessionNumber(tx: DbTx, demoSlot: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`COALESCE(MAX(${demoSessions.sessionNumber}), 0)::int` })
    .from(demoSessions)
    .where(eq(demoSessions.demoSlot, demoSlot));
  return Number(row?.max ?? 0) + 1;
}

export async function getNextMatchCycleNumber(tx: DbTx, matchId: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`COALESCE(MAX(${matchCycles.cycleNumber}), 0)::int` })
    .from(matchCycles)
    .where(eq(matchCycles.matchId, matchId));
  return Number(row?.max ?? 0) + 1;
}

export async function buildDemoSessionViews(
  rows: DemoSession[],
  client: DbClient | DbTx = db
): Promise<DemoSessionView[]> {
  if (rows.length === 0) return [];
  const matchIds = Array.from(new Set(rows.map(r => r.matchId)));
  const cycleIds = Array.from(new Set(rows.map(r => r.cycleId)));

  const [matchRows, cycleRows, inningsRows] = await Promise.all([
    client.select().from(matches).where(inArray(matches.id, matchIds)),
    client.select().from(matchCycles).where(inArray(matchCycles.id, cycleIds)),
    client
      .select()
      .from(innings)
      .where(inArray(innings.cycleId, cycleIds))
      .orderBy(desc(innings.inningsNumber)),
  ]);

  const matchMap = new Map(matchRows.map(m => [m.id, m]));
  const cycleMap = new Map(cycleRows.map(c => [c.id, c]));
  const latestInningsByCycle = new Map<string, (typeof inningsRows)[number]>();
  for (const inn of inningsRows) {
    if (!latestInningsByCycle.has(inn.cycleId)) {
      latestInningsByCycle.set(inn.cycleId, inn);
    }
  }

  return rows.map(row => {
    const m = matchMap.get(row.matchId);
    const c = cycleMap.get(row.cycleId);
    const inn = latestInningsByCycle.get(row.cycleId);
    const fmt = getFormatConfig(m?.matchFormat ?? 't20') ?? T20_FORMAT;
    const configInterval = Number((row.configuration ?? {}).intervalMs);

    return {
      id: row.id,
      shortRef: `D-${row.sessionNumber}`,
      demoSlot: row.demoSlot,
      matchId: m?.publicId ?? row.matchId,
      matchUuid: row.matchId,
      matchName: m?.matchName ?? 'Demo Match',
      matchFormat: m?.matchFormat ?? 't20',
      matchStatus: m?.matchStatus ?? 'scheduled',
      cycleId: row.cycleId,
      cycleNumber: c ? Number(c.cycleNumber) : null,
      sessionNumber: Number(row.sessionNumber),
      status: row.status as DemoSessionStatus,
      ownershipGeneration: Number(row.ownershipGeneration),
      failureReason: row.failureReason ?? null,
      intervalMs:
        Number.isFinite(configInterval) && configInterval > 0
          ? configInterval
          : DEFAULT_SIMULATOR_INTERVAL_MS,
      inningsNumber: inn ? Number(inn.inningsNumber) : null,
      score:
        inn && (inn.legalBalls > 0 || inn.totalRuns > 0 || inn.totalWickets > 0)
          ? {
              runs: inn.totalRuns,
              wickets: inn.totalWickets,
              overs: formatOversDisplay(inn.legalBalls, fmt.ballsPerOver),
            }
          : null,
      startedAt: row.startedAt ? row.startedAt.toISOString() : null,
      stoppedAt: row.stoppedAt ? row.stoppedAt.toISOString() : null,
      completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

export async function listDemoSessionHistoryRows(
  demoSlot: string,
  limit = 20,
  client: DbClient | DbTx = db
): Promise<DemoSession[]> {
  const bounded = Math.max(1, Math.min(limit, 50));
  return client
    .select()
    .from(demoSessions)
    .where(eq(demoSessions.demoSlot, demoSlot))
    .orderBy(desc(demoSessions.sessionNumber))
    .limit(bounded);
}
