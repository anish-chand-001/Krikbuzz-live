import { describe, expect, it } from 'vitest';
import { parseCommentaryOutput } from './schema';

describe('commentary output schema', () => {
  it('accepts valid bounded structured output and fills optional defaults', () => {
    expect(parseCommentaryOutput(JSON.stringify({
      commentary: 'A sharp single to rotate the strike.', category: 'runs', tone: 'neutral', importance: 'normal',
    }))).toMatchObject({ language: 'en', highlights: [] });
  });

  it('normalizes unknown metadata and rejects extra fields, malformed JSON, and overlong lines', () => {
    expect(() => parseCommentaryOutput('{bad')).toThrow('invalid_output');
    expect(parseCommentaryOutput(JSON.stringify({ commentary: 'Dot ball.', category: 'unknown', tone: 'neutral', importance: 'normal' }))).toMatchObject({ category: 'general' });
    expect(() => parseCommentaryOutput(JSON.stringify({ commentary: 'x'.repeat(201), category: 'dot', tone: 'neutral', importance: 'normal' }))).toThrow('invalid_output');
    expect(() => parseCommentaryOutput(JSON.stringify({ commentary: 'Dot ball.', category: 'dot', tone: 'neutral', importance: 'normal', score: 999 }))).toThrow('invalid_output');
  });

  it('normalizes known model synonyms into the restricted output enums', () => {
    expect(parseCommentaryOutput(JSON.stringify({
      commentary: 'A boundary to start the over.', category: 'live', tone: 'exciting', importance: 'medium',
    }))).toMatchObject({ category: 'general', tone: 'excited', importance: 'normal' });
  });

  it('allows a deliberate skip only when commentary is empty', () => {
    expect(parseCommentaryOutput(JSON.stringify({ skip: true, commentary: '' }))).toMatchObject({ skip: true, commentary: '' });
    expect(() => parseCommentaryOutput(JSON.stringify({ skip: false, commentary: '' }))).toThrow('invalid_output');
  });
});
