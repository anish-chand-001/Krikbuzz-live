import { describe, it, expect } from 'vitest';
import {
  createMatchState,
  setMatchReady,
  completeToss,
  startFirstInnings,
  startSecondInnings,
  abandonMatch,
  declareNoResult,
  canStartFirstInnings,
  canStartSecondInnings,
  canMatchContinue,
  getCurrentInnings,
  getOpposingTeamId,
  type MatchState,
  type TossDecision,
} from '../../domain/Match';
import { T20_FORMAT, ODI_FORMAT, getOversFromBalls, getBallsRemaining } from '../../domain/FormatConfig';

describe('Match Domain - Lifecycle Engine', () => {
  const createTestState = (overrides?: Partial<MatchState>): MatchState => {
    return {
      matchId: 'test-match-123',
      homeTeamId: 'team-home',
      awayTeamId: 'team-away',
      formatId: 't20',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
      events: [],
      state: 'SCHEDULED',
      currentInningsNumber: 0,
      ...overrides,
    };
  };

  describe('createMatchState', () => {
    it('TC-MATCH-001: creates initial scheduled match state', () => {
      const state = createMatchState(
        'match-001',
        'team-a',
        'team-b',
        't20',
        T20_FORMAT
      );

      expect(state.matchId).toBe('match-001');
      expect(state.homeTeamId).toBe('team-a');
      expect(state.awayTeamId).toBe('team-b');
      expect(state.formatId).toBe('t20');
      expect(state.state).toBe('SCHEDULED');
      expect(state.currentInningsNumber).toBe(0);
      expect(state.innings1).toBeUndefined();
      expect(state.innings2).toBeUndefined();
      expect(state.toss).toBeUndefined();
      expect(state.result).toBeUndefined();
      expect(state.events).toHaveLength(1);
      expect(state.events[0].type).toBe('MATCH_SCHEDULED');
    });

    it('TC-MATCH-002: records initial event with correct timestamp', () => {
      const now = new Date('2024-01-15T10:00:00.000Z').toISOString();
      const state = createMatchState(
        'match-002',
        'team-a',
        'team-b',
        't20',
        T20_FORMAT,
        now
      );

      expect(state.events[0].type).toBe('MATCH_SCHEDULED');
      expect(state.createdAt).toBe(now);
      expect(state.updatedAt).toBe(now);
    });
  });

  describe('setMatchReady', () => {
    it('TC-MATCH-003: transitions SCHEDULED to READY', () => {
      const state = createTestState({
        state: 'SCHEDULED',
        format: T20_FORMAT,
        events: [{ type: 'MATCH_SCHEDULED', matchId: 'test-match-123', timestamp: new Date().toISOString() }]
      });
      const newState = setMatchReady(state);

      expect(newState.state).toBe('READY');
      expect(newState.events).toHaveLength(2);
      expect(newState.events[1].type).toBe('MATCH_READY');
    });

    it('TC-MATCH-004: throws when transitioning from non-SCHEDULED state', () => {
      const state = createTestState({ state: 'READY' });

      expect(() => setMatchReady(state)).toThrow('Cannot transition from READY to READY');
    });
  });

  describe('completeToss', () => {
    it('TC-MATCH-005: completes toss with bat_first decision', () => {
      const state = createTestState({ state: 'READY' });
      const newState = completeToss(state, 'team-home', 'bat_first');

      expect(newState.state).toBe('TOSS_COMPLETED');
      expect(newState.toss?.wonByTeamId).toBe('team-home');
      expect(newState.toss?.decision).toBe('bat_first');
      expect(newState.firstInningsTeamId).toBe('team-home');
      expect(newState.secondInningsTeamId).toBe('team-away');
      expect(newState.events[newState.events.length - 1].type).toBe('TOSS_COMPLETED');
    });

    it('TC-MATCH-006: completes toss with field_first decision', () => {
      const state = createTestState({ state: 'READY' });
      const newState = completeToss(state, 'team-away', 'field_first');

      // Away team wins toss, chooses field -> home team bats first
      expect(newState.firstInningsTeamId).toBe('team-home');
      expect(newState.secondInningsTeamId).toBe('team-away');
    });

    it('TC-MATCH-007: generates TOSS_COMPLETED event with correct winner', () => {
      const state = createTestState({ state: 'READY' });
      const newState = completeToss(state, 'team-home', 'bat_first');

      const tossEvent = newState.events.find(e => e.type === 'TOSS_COMPLETED');
      expect(tossEvent).toBeDefined();
      expect((tossEvent as any).winningTeamId).toBe('team-home');
      expect((tossEvent as any).decision).toBe('bat_first');
    });
  });

  describe('startFirstInnings', () => {
    it('TC-MATCH-008: starts first innings from TOSS_COMPLETED state', () => {
      const tossState = completeToss(
        createTestState({ state: 'READY' }),
        'team-home',
        'bat_first'
      );
      const startedState = startFirstInnings(tossState);

      expect(startedState.state).toBe('IN_PROGRESS');
      expect(startedState.currentInningsNumber).toBe(1);
      expect(startedState.innings1).toBeDefined();
      expect(startedState.innings1?.status).toBe('not_started');
      expect(startedState.innings1?.battingTeamId).toBe('team-home');
      expect(startedState.innings1?.bowlingTeamId).toBe('team-away');
    });

    it('TC-MATCH-009: throws when starting from wrong state', () => {
      const state = createTestState({ state: 'SCHEDULED' });

      expect(() => startFirstInnings(state)).toThrow();
    });

    it('TC-MATCH-010: records MATCH_STARTED and INNINGS_STARTED events', () => {
      const tossState = completeToss(
        createTestState({ state: 'READY' }),
        'team-home',
        'bat_first'
      );
      const startedState = startFirstInnings(tossState);

      const inningsEvents = startedState.events.filter(e => e.type.startsWith('INNINGS_'));
      const matchStartedEvent = startedState.events.find(e => e.type === 'MATCH_STARTED');

      expect(inningsEvents.some(e => e.type === 'INNINGS_STARTED')).toBe(true);
      expect(matchStartedEvent).toBeDefined();
    });
  });

  describe('startSecondInnings', () => {
    it('TC-MATCH-011: throws when first innings not completed', () => {
      const state = createTestState({
        state: 'INNINGS_BREAK',
        innings1: { inningsNumber: 1, status: 'in_progress', balls: 0 } as any,
      });

      expect(() => startSecondInnings(state)).toThrow('First innings must be completed');
    });

    it('TC-MATCH-012: throws when not in INNINGS_BREAK state', () => {
      const state = createTestState({ state: 'IN_PROGRESS' });

      expect(() => startSecondInnings(state)).toThrow();
    });

    it('TC-MATCH-013: properly sets target when first innings is complete', () => {
      const state = createTestState({
        state: 'INNINGS_BREAK',
        innings1: {
          inningsNumber: 1,
          status: 'completed',
          score: 160,
          wickets: 8,
          overs: 20,
          balls: 120,
          battingTeamId: 'team-home',
          bowlingTeamId: 'team-away',
          extrasConceded: { wides: 2, no_balls: 1, byes: 0, leg_byes: 1, penalty_runs: 0, total: 4 },
          currentBatter: 'batter-1',
          strikerBatter: 'batter-1',
          nonStrikerBatter: 'batter-2',
          strike: 'batter-1',
        } as any,
        innings2: undefined,
        secondInningsTeamId: 'team-away',
        firstInningsTeamId: 'team-home',
        format: T20_FORMAT,
        currentInningsNumber: 1,
      });

      const startedState = startSecondInnings(state);

      expect(startedState.state).toBe('IN_PROGRESS');
      expect(startedState.currentInningsNumber).toBe(2);
      expect(startedState.innings2?.requiredRuns).toBe(161); // score + 1
      expect(startedState.innings2?.battingTeamId).toBe('team-away');
    });

    it('TC-MATCH-014: calculates required run rate correctly', () => {
      const state = createTestState({
        state: 'INNINGS_BREAK',
        innings1: {
          inningsNumber: 1,
          status: 'completed',
          score: 180,
          wickets: 10,
          overs: 20,
          balls: 120,
          battingTeamId: 'team-home',
          bowlingTeamId: 'team-away',
          extrasConceded: { wides: 0, no_balls: 0, byes: 0, leg_byes: 0, penalty_runs: 0, total: 0 },
          currentBatter: 'batter-1',
          strikerBatter: 'batter-1',
          nonStrikerBatter: 'batter-2',
          strike: 'batter-1',
        } as any,
        innings2: undefined,
        secondInningsTeamId: 'team-away',
        firstInningsTeamId: 'team-home',
        format: T20_FORMAT,
        currentInningsNumber: 1,
      });

      const startedState = startSecondInnings(state);

      expect(startedState.innings2?.requiredRuns).toBe(181);
      // Target is 181 in 20 overs = 9.05 RRR
      expect(startedState.innings2?.requiredRate).toBeGreaterThan(9);
    });
  });

  describe('abandonMatch', () => {
    it('TC-MATCH-015: abandons match with reason', () => {
      const state = createTestState({ state: 'IN_PROGRESS' });
      const abandonedState = abandonMatch(state, 'Rain interruption');

      expect(abandonedState.state).toBe('ABANDONED');
      expect(abandonedState.result?.resultType).toBe('abandoned');
      expect(abandonedState.events.some(e => e.type === 'MATCH_ABANDONED')).toBe(true);
    });

    it('TC-MATCH-016: throws when match already completed', () => {
      const state = createTestState({
        state: 'COMPLETED',
        result: { winningTeamId: 'team-home', margin: 20, resultType: 'won' } as any,
      });

      expect(() => abandonMatch(state, 'reason')).toThrow('Match already completed');
    });
  });

  describe('declareNoResult', () => {
    it('TC-MATCH-017: declares no result match', () => {
      const state = createTestState({ state: 'IN_PROGRESS' });
      const noResultState = declareNoResult(state);

      expect(noResultState.state).toBe('NO_RESULT');
      expect(noResultState.result?.resultType).toBe('no_result');
    });

    it('TC-MATCH-018: throws when match already completed', () => {
      const state = createTestState({ state: 'COMPLETED' });

      expect(() => declareNoResult(state)).toThrow();
    });
  });

  describe('canStartFirstInnings', () => {
    it('TC-MATCH-019: returns true when in TOSS_COMPLETED state', () => {
      const state = createTestState({
        state: 'TOSS_COMPLETED',
        format: T20_FORMAT,
        firstInningsTeamId: 'team-home'
      });
      expect(canStartFirstInnings(state)).toBe(true);
    });

    it('TC-MATCH-020: returns true when in READY state', () => {
      const state = createTestState({
        state: 'READY',
        format: T20_FORMAT,
        firstInningsTeamId: 'team-home'
      });
      expect(canStartFirstInnings(state)).toBe(true);
    });

    it('TC-MATCH-021: returns false when in wrong state', () => {
      const state = createTestState({ state: 'SCHEDULED' });
      expect(canStartFirstInnings(state)).toBe(false);
    });
  });

  describe('canStartSecondInnings', () => {
    it('TC-MATCH-022: returns true when in INNINGS_BREAK with completed innings1', () => {
      const state = createTestState({
        state: 'INNINGS_BREAK',
        innings1: { inningsNumber: 1, status: 'completed' } as any,
      });
      expect(canStartSecondInnings(state)).toBe(true);
    });

    it('TC-MATCH-023: returns false when innings not completed', () => {
      const state = createTestState({
        state: 'INNINGS_BREAK',
        innings1: { inningsNumber: 1, status: 'in_progress' } as any,
      });
      expect(canStartSecondInnings(state)).toBe(false);
    });

    it('TC-MATCH-024: returns false when not in INNINGS_BREAK', () => {
      const state = createTestState({ state: 'IN_PROGRESS' });
      expect(canStartSecondInnings(state)).toBe(false);
    });
  });

  describe('canMatchContinue', () => {
    it('TC-MATCH-025: returns true for active match states', () => {
      expect(canMatchContinue(createTestState({ state: 'SCHEDULED' }))).toBe(true);
      expect(canMatchContinue(createTestState({ state: 'IN_PROGRESS' }))).toBe(true);
      expect(canMatchContinue(createTestState({ state: 'TOSS_COMPLETED' }))).toBe(true);
    });

    it('TC-MATCH-026: returns false for terminal states', () => {
      expect(canMatchContinue(createTestState({ state: 'COMPLETED' }))).toBe(false);
      expect(canMatchContinue(createTestState({ state: 'ABANDONED' }))).toBe(false);
      expect(canMatchContinue(createTestState({ state: 'NO_RESULT' }))).toBe(false);
    });
  });

  describe('getCurrentInnings', () => {
    it('TC-MATCH-027: returns innings1 when innings 1 is active', () => {
      const state = createTestState({
        currentInningsNumber: 1,
        innings1: { inningsNumber: 1 } as any,
      });
      expect(getCurrentInnings(state)).toBe(state.innings1);
    });

    it('TC-MATCH-028: returns innings2 when innings 2 is active', () => {
      const state = createTestState({
        currentInningsNumber: 2,
        innings2: { inningsNumber: 2 } as any,
      });
      expect(getCurrentInnings(state)).toBe(state.innings2);
    });
  });

  describe('getOpposingTeamId', () => {
    it('TC-MATCH-029: returns away team when given home team ID', () => {
      const state = createTestState();
      expect(getOpposingTeamId(state, 'team-home')).toBe('team-away');
    });

    it('TC-MATCH-030: returns home team when given away team ID', () => {
      const state = createTestState();
      expect(getOpposingTeamId(state, 'team-away')).toBe('team-home');
    });
  });

  describe('Format integration', () => {
    it('TC-MATCH-031: integrates with T20 format configuration', () => {
      const state = createMatchState(
        'match-t20',
        'team-a',
        'team-b',
        't20',
        T20_FORMAT
      );

      expect(state.format?.maxOvers).toBe(20);
      expect(state.format?.maxBalls).toBe(120);
      expect(state.format?.maxWickets).toBe(10);
    });

    it('TC-MATCH-032: integrates with ODI format configuration', () => {
      const state = createMatchState(
        'match-odi',
        'team-a',
        'team-b',
        'odi',
        ODI_FORMAT
      );

      expect(state.format?.maxOvers).toBe(50);
      expect(state.format?.maxBalls).toBe(300);
      expect(state.format?.maxWickets).toBe(10);
    });
  });

  describe('Event sequencing', () => {
    it('TC-MATCH-033: events follow proper sequence for complete match flow', () => {
      let state = createMatchState('match-events', 'team-a', 'team-b', 't20', T20_FORMAT);

      state = setMatchReady(state);
      state = completeToss(state, 'team-a', 'bat_first');
      state = startFirstInnings(state);

      const eventTypes = state.events.map(e => e.type);
      expect(eventTypes).toContain('MATCH_SCHEDULED');
      expect(eventTypes).toContain('MATCH_READY');
      expect(eventTypes).toContain('TOSS_COMPLETED');
      expect(eventTypes).toContain('MATCH_STARTED');
    });
  });
});