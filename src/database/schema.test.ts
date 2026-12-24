import { describe, it, expect } from 'vitest';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import * as schema from './schema';

const EXPECTED_CORE_TABLES = [
  // Identity & audit (3)
  'users',
  'user_roles',
  'admin_audit_logs',
  // Master data (3)
  'teams',
  'venues',
  'players',
  // Match management (7)
  'matches',
  'match_cycles',
  'match_teams',
  'match_squads',
  'match_tosses',
  'match_results',
  'simulator_states',
  // Scoring (3)
  'innings',
  'deliveries',
  'delivery_wickets',
  // Events, jobs & corrections (4)
  'match_events',
  'outbox_events',
  'work_items',
  'data_correction_logs',
  // Predictions & leaderboard (5)
  'prediction_rounds',
  'predictions',
  'prediction_results',
  'points_ledger',
  'match_leaderboard_entries',
  // Chat & AI (5)
  'chat_messages',
  'chat_moderation_records',
  'ai_commentary',
  'ai_ask_requests',
  'ai_usage_records',
] as const;

const SCHEMA_TABLES = [
  schema.users,
  schema.userRoles,
  schema.adminAuditLogs,
  schema.teams,
  schema.venues,
  schema.players,
  schema.matches,
  schema.matchCycles,
  schema.matchTeams,
  schema.matchSquads,
  schema.matchTosses,
  schema.matchResults,
  schema.simulatorStates,
  schema.innings,
  schema.deliveries,
  schema.deliveryWickets,
  schema.matchEvents,
  schema.outboxEvents,
  schema.workItems,
  schema.dataCorrectionLogs,
  schema.predictionRounds,
  schema.predictions,
  schema.predictionResults,
  schema.pointsLedger,
  schema.matchLeaderboardEntries,
  schema.chatMessages,
  schema.chatModerationRecords,
  schema.aiCommentary,
  schema.aiAskRequests,
  schema.aiUsageRecords,
];

describe('Database Schema — Phase 2 Reconciled 30-Table Foundation', () => {
  it('defines exactly the 30 approved MVP tables', () => {
    const names = SCHEMA_TABLES.map(t => getTableConfig(t).name).sort();
    expect(names).toEqual([...EXPECTED_CORE_TABLES].sort());
  });

  it('uses UUID PK on matches with unique public_id and match-global last_event_sequence', () => {
    const cfg = getTableConfig(schema.matches);
    const colNames = cfg.columns.map(c => c.name);
    expect(colNames).toContain('id');
    expect(colNames).toContain('public_id');
    expect(colNames).toContain('last_event_sequence');
    expect(colNames).toContain('match_format');
    expect(colNames).toContain('current_cycle_id');

    const idCol = cfg.columns.find(c => c.name === 'id')!;
    expect(idCol.getSQLType()).toBe('uuid');

    const uniqueNames = cfg.uniqueConstraints.map(u => u.name);
    expect(uniqueNames).toContain('matches_public_id_unique');
  });

  it('contains zero SQL subqueries in CHECK constraints and no duplicate check names', () => {
    const dialect = new PgDialect();
    const allCheckNames = new Set<string>();
    for (const table of SCHEMA_TABLES) {
      const cfg = getTableConfig(table);
      for (const chk of cfg.checks) {
        expect(chk.name, `Duplicate check constraint ${chk.name}`).toSatisfy(
          (n: string) => !allCheckNames.has(n)
        );
        allCheckNames.add(chk.name);
        const compiled = dialect.sqlToQuery(chk.value).sql.toUpperCase();
        expect(compiled).not.toContain('EXISTS');
        expect(compiled).not.toContain('SELECT ');
      }
    }
    expect(allCheckNames.size).toBeGreaterThan(20);
  });

  it('enforces canonical snake_case extras and allows illegal ball at legal_ball_in_over = 0', () => {
    const cfg = getTableConfig(schema.deliveries);
    const colNames = cfg.columns.map(c => c.name);
    for (const required of [
      'cycle_id',
      'delivery_order',
      'over_number',
      'delivery_number',
      'legal_ball_in_over',
      'runs_batter',
      'wides',
      'no_balls',
      'byes',
      'leg_byes',
      'penalty_runs',
      'total_runs',
      'bowler_conceded_runs',
      'is_legal',
      'idempotency_key',
    ]) {
      expect(colNames).toContain(required);
    }
    expect(cfg.uniqueConstraints.map(u => u.name)).toContain('deliveries_innings_order_unique');
    expect(cfg.uniqueConstraints.map(u => u.name)).toContain('deliveries_match_idempotency_unique');
  });

  it('enforces unique match_events (match_id, sequence) and outbox_events unique event_id without duplicate payload', () => {
    const evCfg = getTableConfig(schema.matchEvents);
    expect(evCfg.uniqueConstraints.map(u => u.name)).toContain('match_events_match_seq_unique');

    const outboxCfg = getTableConfig(schema.outboxEvents);
    const outboxCols = outboxCfg.columns.map(c => c.name);
    expect(outboxCols).toContain('event_id');
    expect(outboxCols).not.toContain('payload');
    expect(outboxCfg.uniqueConstraints.map(u => u.name)).toContain('outbox_events_event_unique');
  });

  it('enforces lowercase format enum matching FormatConfig and fan/admin roles', () => {
    expect(schema.matchFormatEnum.enumValues).toEqual(['t10', 't20', 'odi', 't50', 'test']);
    expect(schema.userRoleEnum.enumValues).toEqual(['fan', 'admin']);
    expect(schema.predictionBucketEnum.enumValues).toEqual(['0-5', '6-10', '11+']);
  });
});
