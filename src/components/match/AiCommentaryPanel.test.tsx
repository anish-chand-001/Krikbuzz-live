import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiCommentaryPanel, type CommentaryCardData } from './AiCommentaryPanel';

const card = (id: string, eventSequence: number, headline: string): CommentaryCardData => ({
  id, eventSequence, deliveryId: `delivery-${id}`, batchStartSequence: eventSequence - 3,
  batchEndSequence: eventSequence, deliveryCount: 4, over: 8, trigger: 'normal', headline,
  text: `${headline} reflects the recent passage of play.`, category: 'general', tone: 'neutral',
  language: 'en', createdAt: '2026-12-24T06:00:00.000Z',
});

describe('AI commentary panel', () => {
  it('shows a real empty state without placeholder commentary', () => {
    const html = renderToStaticMarkup(<AiCommentaryPanel commentary={[]} />);
    expect(html).toContain('AI COMMENTATOR');
    expect(html).toContain('Following the match');
    expect(html).toContain('Commentary appears after a meaningful passage of play');
    expect(html).not.toContain('Three boundaries in four deliveries');
  });

  it('shows the latest persisted insight and keeps earlier commentary available', () => {
    const html = renderToStaticMarkup(<AiCommentaryPanel commentary={[
      card('old', 8, 'Steady start'), card('new', 15, 'Momentum shift'),
    ]} />);
    expect(html).toContain('Momentum shift');
    expect(html).toContain('Deliveries 12–15');
    expect(html).toContain('Earlier commentary (1)');
    expect(html).toContain('Steady start');
  });

  it('shows a calm fallback when the provider has exhausted retries', () => {
    const html = renderToStaticMarkup(<AiCommentaryPanel commentary={[]} temporarilyUnavailable />);
    expect(html).toContain('Commentary is temporarily unavailable. Live scoring continues as normal.');
  });

  it('switches from analyzing to the persisted commentary state when a result arrives', () => {
    const waiting = renderToStaticMarkup(<AiCommentaryPanel commentary={[]} analyzing />);
    const resolved = renderToStaticMarkup(<AiCommentaryPanel commentary={[card('arrived', 19, 'Chase steadies')]} />);
    expect(waiting).toContain('Analyzing');
    expect(waiting).toContain('latest deliveries are being reviewed');
    expect(resolved).toContain('Live insight');
    expect(resolved).toContain('Chase steadies');
    expect(resolved).not.toContain('Analyzing');
  });
});
