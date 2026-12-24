'use client';

import { useMemo } from 'react';
import { cn } from '@/lib/utils/cn';

export interface CommentaryCardData {
  id: string;
  eventSequence: number;
  deliveryId: string;
  batchStartSequence: number;
  batchEndSequence: number;
  deliveryCount: number;
  over: number;
  trigger: string;
  headline: string;
  text: string;
  category: string;
  tone: string;
  language: string;
  createdAt: string;
}

function CommentatorAvatar({ mood }: { mood?: string }) {
  const excited = mood === 'excited' || mood === 'celebratory';
  return (
    <span
      className={cn(
        'inline-flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-kb-elevated sm:h-12 sm:w-12',
        excited ? 'border-kb-primary' : 'border-kb-border'
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 48 48" className="h-9 w-9 sm:h-10 sm:w-10" fill="none">
        <path d="M10 23a14 14 0 0 1 28 0" stroke="var(--color-primary)" strokeWidth="3.5" strokeLinecap="round" />
        <path
          d="M9 22h4v11h-4a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3ZM39 22h-4v11h4a3 3 0 0 0 3-3v-5a3 3 0 0 0-3-3Z"
          fill="var(--color-primary-hover)"
          stroke="var(--color-primary)"
          strokeWidth="1.5"
        />
        <path
          d="M14 24a10 10 0 0 1 20 0v7a10 10 0 0 1-20 0v-7Z"
          fill="var(--color-score-fg)"
          stroke="var(--color-secondary)"
          strokeWidth="1.5"
        />
        <path d="M19 28h.1M29 28h.1" stroke="var(--color-secondary)" strokeWidth="3.5" strokeLinecap="round" />
        <path
          d="M20 33c2.2 2 5.8 2 8 0"
          stroke="var(--color-primary)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path d="M34 31c4 0 6 2 6 5v1" stroke="var(--color-primary)" strokeWidth="2" strokeLinecap="round" />
        <circle cx="40" cy="38" r="2" fill="var(--color-brand-accent)" />
        <path
          d="m24 10 1.2 2.4 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4L24 10Z"
          fill="var(--color-brand-accent)"
        />
      </svg>
    </span>
  );
}

const eventLabels: Record<string, string> = {
  wicket: 'Wicket',
  hat_trick: 'Hat-trick',
  hat_trick_opportunity: 'Hat-trick chance',
  six_streak: 'Sixes',
  boundary_streak: 'Boundaries',
  batter_milestone: 'Milestone',
  bowler_milestone: 'Bowling milestone',
  innings_complete: 'Innings complete',
  super_over_transition: 'Super over',
  final_over_pressure: 'Final over',
  required_rate_shift: 'Rate shift',
  match_complete: 'Match complete',
};

function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function eventToneClass(category: string): string {
  if (category === 'wicket' || category === 'result') {
    return 'border-kb-danger-border bg-kb-danger-bg text-kb-danger';
  }
  if (category === 'six' || category === 'boundary') {
    return 'border-kb-success-border bg-kb-success-bg text-kb-success';
  }
  return 'border-kb-info-border bg-kb-info-bg text-kb-info';
}

export function AiCommentaryPanel({
  commentary,
  analyzing = false,
  temporarilyUnavailable = false,
}: {
  commentary: CommentaryCardData[];
  analyzing?: boolean;
  temporarilyUnavailable?: boolean;
}) {
  const ordered = useMemo(
    () => [...commentary].sort((a, b) => a.eventSequence - b.eventSequence),
    [commentary]
  );
  const latest = ordered.at(-1);
  const previous = ordered.slice(0, -1).reverse();

  const statusLabel = analyzing
    ? 'Analyzing'
    : temporarilyUnavailable
      ? 'Unavailable'
      : latest
        ? 'Live insight'
        : 'Tracking play';

  return (
    <section
      aria-labelledby="ai-commentary-heading"
      className="mb-5 overflow-hidden rounded-xl border border-kb-border bg-kb-surface shadow-sm"
    >
      <div className="flex items-center justify-between gap-3 border-b border-kb-border px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <CommentatorAvatar mood={latest?.tone} />
          <div className="min-w-0">
            <p
              id="ai-commentary-heading"
              className="text-[11px] font-extrabold tracking-[0.16em] text-kb-primary"
            >
              AI COMMENTATOR
            </p>
            <p className="mt-0.5 truncate text-xs text-kb-fg-muted">
              Cricket context, in the moment
            </p>
          </div>
        </div>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-kb-surface px-2.5 py-1 text-[11px] font-semibold',
            temporarilyUnavailable
              ? 'border-kb-warning-border text-kb-warning'
              : 'border-kb-border text-kb-fg-muted'
          )}
        >
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              analyzing
                ? 'animate-pulse bg-kb-warning motion-reduce:animate-none'
                : temporarilyUnavailable
                  ? 'bg-kb-warning'
                  : 'bg-kb-success'
            )}
            aria-hidden="true"
          />
          {statusLabel}
        </span>
      </div>

      <div className="px-4 py-4 sm:px-5 sm:py-5" aria-live="polite" aria-atomic="true">
        {latest ? (
          <article key={latest.id} className="kb-rise min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold leading-tight tracking-tight text-kb-fg sm:text-2xl">
                {latest.headline}
              </h2>
              {eventLabels[latest.trigger] ? (
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                    eventToneClass(latest.category)
                  )}
                >
                  {eventLabels[latest.trigger]}
                </span>
              ) : null}
            </div>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-kb-fg-secondary sm:text-base">
              “{latest.text}”
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-kb-fg-muted">
              {latest.over > 0 ? <span>Over {latest.over}</span> : null}
              <span className="tabular-nums">
                Deliveries {latest.batchStartSequence}–{latest.batchEndSequence}
              </span>
              <span>
                {latest.deliveryCount} ball{latest.deliveryCount === 1 ? '' : 's'} reviewed
              </span>
              <span className="tabular-nums">Seq {latest.eventSequence}</span>
              {timeLabel(latest.createdAt) ? (
                <time dateTime={latest.createdAt}>{timeLabel(latest.createdAt)}</time>
              ) : null}
            </div>
          </article>
        ) : (
          <div className="flex items-start gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold leading-tight text-kb-fg">
                Following the match
              </h2>
              <p className="mt-1 text-sm leading-6 text-kb-fg-secondary">
                {temporarilyUnavailable
                  ? 'Commentary is temporarily unavailable. Live scoring continues as normal.'
                  : analyzing
                    ? 'The latest deliveries are being reviewed for a useful match update.'
                    : 'Commentary appears after a meaningful passage of play or a major moment.'}
              </p>
            </div>
          </div>
        )}

        {previous.length ? (
          <details className="mt-4 border-t border-kb-border pt-2">
            <summary className="flex min-h-[44px] w-full cursor-pointer list-none items-center gap-1.5 text-xs font-semibold text-kb-fg-muted transition-colors hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring [&::-webkit-details-marker]:hidden">
              <span aria-hidden="true" className="text-sm leading-none">
                +
              </span>
              Earlier commentary ({previous.length})
            </summary>
            <ol className="mt-1 space-y-2">
              {previous.map(item => (
                <li
                  key={item.id}
                  className="rounded-lg border border-kb-border bg-kb-elevated px-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <p className="text-sm font-bold text-kb-fg">{item.headline}</p>
                    <span className="text-[10px] tabular-nums text-kb-fg-muted">
                      Seq {item.eventSequence} · {timeLabel(item.createdAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-kb-fg-secondary">{item.text}</p>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
      </div>
    </section>
  );
}
