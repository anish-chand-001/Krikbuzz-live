import { describe, it, expect } from 'vitest';
import { evaluateRuleBasedModeration, sanitizeChatText } from './moderation-service';

describe('Phase 6 — Deterministic rule-based chat moderation (non-AI)', () => {
  it('allows clean cricket messages and strips control characters', () => {
    expect(sanitizeChatText('What a shot!\u0000\u0007')).toBe('What a shot!');
    expect(evaluateRuleBasedModeration('Brilliant cover drive by Kohli!')).toEqual({
      decision: 'allowed',
      reason: null,
      sanitizedText: 'Brilliant cover drive by Kohli!',
    });
  });

  it('rejects empty, oversized, abusive, spam-link, and duplicate messages', () => {
    expect(evaluateRuleBasedModeration('   ').decision).toBe('rejected');
    expect(evaluateRuleBasedModeration('a'.repeat(501)).decision).toBe('rejected');
    expect(evaluateRuleBasedModeration('you are an idiot').decision).toBe('rejected');
    expect(evaluateRuleBasedModeration('gooooooooooool').decision).toBe('rejected');
    expect(
      evaluateRuleBasedModeration('https://a.com https://b.com https://c.com').decision
    ).toBe('rejected');
    expect(evaluateRuleBasedModeration('Nice six!', ['nice six!']).decision).toBe('rejected');
  });
});
