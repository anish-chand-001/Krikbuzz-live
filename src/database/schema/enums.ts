import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Canonical PostgreSQL enums for Krikbuzz Live (reconciled in Phase 1).
 * Format IDs match src/cricket/domain/FormatConfig.ts (lowercase).
 */

export const userRoleEnum = pgEnum('user_role', ['fan', 'admin']);

export const accountStatusEnum = pgEnum('account_status', ['active', 'suspended', 'disabled']);

export const playerRoleEnum = pgEnum('player_role', [
  'batter',
  'bowler',
  'all_rounder',
  'wicket_keeper',
]);

export const matchFormatEnum = pgEnum('match_format', ['t10', 't20', 'odi', 't50', 'test']);

export const matchSourceEnum = pgEnum('match_source', ['simulator', 'provider']);

export const matchStatusEnum = pgEnum('match_status', [
  'scheduled',
  'ready',
  'toss_completed',
  'live',
  'innings_break',
  'super_over_pending',
  'super_over_in_progress',
  'interrupted',
  'completed',
  'abandoned',
  'no_result',
]);

export const tossDecisionEnum = pgEnum('toss_decision', ['bat_first', 'field_first']);

export const matchResultTypeEnum = pgEnum('match_result_type', [
  'win_by_runs',
  'win_by_wickets',
  'tie',
  'draw',
  'no_result',
  'abandoned',
  'super_over',
]);

export const squadSelectionStatusEnum = pgEnum('squad_selection_status', [
  'playing_xi',
  'substitute',
  'bench',
]);

export const inningsStatusEnum = pgEnum('innings_status', [
  'not_started',
  'in_progress',
  'completed',
  'abandoned',
  'declared',
]);

export const wicketKindEnum = pgEnum('wicket_kind', [
  'bowled',
  'caught',
  'caught_and_bowled',
  'lbw',
  'stumped',
  'run_out',
  'hit_wicket',
  'obstructing_the_field',
  'timed_out',
  'retired_hurt',
  'retired_out',
]);

export const simulatorStatusEnum = pgEnum('simulator_status', ['idle', 'active', 'paused']);

export const matchEventTypeEnum = pgEnum('match_event_type', [
  'match.started',
  'match.cycle.started',
  'innings.started',
  'delivery.recorded',
  'over.completed',
  'wicket.fallen',
  'innings.completed',
  'match.completed',
  'prediction.settled',
  'chat.posted',
  'commentary.created',
  'analyst.insight.created',
  'analyst.insight.updated',
  'analyst.insight.stale',
  'demo.session.created',
  'demo.session.started',
  'demo.session.stopping',
  'demo.session.stopped',
  'demo.session.completed',
  'demo.session.failed',
]);

export const outboxStatusEnum = pgEnum('outbox_status', [
  'pending',
  'processing',
  'published',
  'dead_letter',
]);

export const workStatusEnum = pgEnum('work_status', [
  'pending',
  'leased',
  'completed',
  'dead_letter',
]);

export const predictionBucketEnum = pgEnum('prediction_bucket', ['0-5', '6-10', '11+']);

export const predictionRoundStatusEnum = pgEnum('prediction_round_status', [
  'open',
  'locked',
  'settled',
  'cancelled',
]);

export const predictionResultTypeEnum = pgEnum('prediction_result_type', [
  'exact',
  'adjacent',
  'miss',
  'cancelled',
]);

export const moderationDecisionEnum = pgEnum('moderation_decision', [
  'allowed',
  'rejected',
  'unavailable',
]);

export const aiGenerationStatusEnum = pgEnum('ai_generation_status', [
  'pending',
  'completed',
  'failed',
]);
