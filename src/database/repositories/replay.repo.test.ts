import { describe, it, expect } from 'vitest';
import {
  clampReplayLimit,
  DEFAULT_REPLAY_LIMIT,
  MAX_REPLAY_LIMIT,
  parseAndValidateCursor,
  ReplayCursorError,
} from './replay.repo';

describe('replay.repo cursor validation & pagination bounds', () => {
  it('handles empty/zero/valid/latest cursors properly', () => {
    expect(parseAndValidateCursor(undefined, 0)).toBe(0);
    expect(parseAndValidateCursor(null, 10)).toBe(0);
    expect(parseAndValidateCursor('', 10)).toBe(0);
    expect(parseAndValidateCursor('0', 0)).toBe(0);
    expect(parseAndValidateCursor('105', 110)).toBe(105);
    expect(parseAndValidateCursor(110, 110)).toBe(110);
  });

  it('rejects negative, non-integer, non-numeric, and future cursors', () => {
    for (const bad of ['-1', '1.5', 'abc', '10abc', -5, 2.3, Number.NaN, Infinity]) {
      expect(() => parseAndValidateCursor(bad as string | number, 100)).toThrow(ReplayCursorError);
    }

    try {
      parseAndValidateCursor('101', 100);
      expect.unreachable('Expected INVALID_CURSOR');
    } catch (err) {
      expect(err).toBeInstanceOf(ReplayCursorError);
      expect((err as ReplayCursorError).code).toBe('INVALID_CURSOR');
    }
  });

  it('clamps replay limits to safe bounded pages', () => {
    expect(clampReplayLimit(undefined)).toBe(DEFAULT_REPLAY_LIMIT);
    expect(clampReplayLimit('0')).toBe(DEFAULT_REPLAY_LIMIT);
    expect(clampReplayLimit('-10')).toBe(DEFAULT_REPLAY_LIMIT);
    expect(clampReplayLimit('50')).toBe(50);
    expect(clampReplayLimit('99999')).toBe(MAX_REPLAY_LIMIT);
  });
});
