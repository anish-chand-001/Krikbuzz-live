import { describe, it, expect, vi } from 'vitest';
import { listMatches, listMatchesQuerySchema } from './match-service';

describe('Match listing service (Phase 9)', () => {
  it('validates canonical lowercase formats, statuses, and bounded page sizes', () => {
    const defaults = listMatchesQuerySchema.parse({});
    expect(defaults).toEqual({
      sort: 'scheduled_start_at',
      order: 'desc',
      page: 1,
      pageSize: 20,
    });

    for (const fmt of ['t10', 't20', 'odi', 't50', 'test']) {
      expect(listMatchesQuerySchema.safeParse({ format: fmt }).success).toBe(true);
    }

    expect(listMatchesQuerySchema.safeParse({ format: 'T20' }).success).toBe(false);
    expect(listMatchesQuerySchema.safeParse({ status: 'invalid' }).success).toBe(false);
    expect(listMatchesQuerySchema.safeParse({ pageSize: 100 }).success).toBe(false);
    expect(listMatchesQuerySchema.safeParse({ page: 0 }).success).toBe(false);
  });

  it('batches match, team, cycle, and innings queries with zero N+1 and hides simulator internals', async () => {
    let callIdx = 0;
    const responses = [
      [{ total: 1 }],
      [
        {
          id: 'm-uuid-1',
          publicId: 'demo',
          matchName: 'IND vs AUS',
          matchFormat: 't20',
          source: 'simulator',
          matchStatus: 'live',
          currentCycleId: 'c-uuid-1',
          lastEventSequence: 12,
          scheduledStartAt: null,
          updatedAt: new Date('2026-12-23T12:00:00.000Z'),
        },
      ],
      [
        { matchId: 'm-uuid-1', teamPosition: 1, id: 't1', name: 'India XI', shortName: 'IND', logoUrl: null },
        { matchId: 'm-uuid-1', teamPosition: 2, id: 't2', name: 'Australia XI', shortName: 'AUS', logoUrl: null },
      ],
      [{ id: 'c-uuid-1', cycleNumber: 1 }],
      [
        {
          cycleId: 'c-uuid-1',
          inningsNumber: 1,
          battingTeamId: 't1',
          bowlingTeamId: 't2',
          totalRuns: 24,
          totalWickets: 1,
          legalBalls: 12,
          targetRuns: null,
        },
      ],
    ];

    const makeChain = () => {
      const data = responses[callIdx++];
      const chain: Record<string, unknown> = {};
      chain.from = () => chain;
      chain.innerJoin = () => chain;
      chain.where = () => chain;
      chain.orderBy = () => chain;
      chain.limit = () => chain;
      chain.offset = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(data).then(resolve);
      return chain;
    };

    const fakeDb = { select: vi.fn(() => makeChain()) };
    const result = await listMatches(
      listMatchesQuerySchema.parse({ format: 't20', status: 'live' }),
      fakeDb as never
    );

    expect(fakeDb.select).toHaveBeenCalledTimes(5); // count + matches + 3 batched queries
    expect(result.pagination).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expect(result.matches[0]).toMatchObject({
      id: 'demo',
      format: 't20',
      status: 'live',
      lastSeq: 12,
      cycleNumber: 1,
      score: { runs: 24, wickets: 1, legalBalls: 12, overs: '2.0', runRate: 12 },
    });
    expect('leaseOwner' in result.matches[0]).toBe(false);
    expect('ownershipGeneration' in result.matches[0]).toBe(false);
  });
});
