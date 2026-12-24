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
  return (
    <span className={cn(
      'relative inline-flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-sky-300/70 bg-gradient-to-br from-sky-100 via-white to-emerald-100 shadow-sm dark:border-sky-800 dark:from-sky-950 dark:via-slate-900 dark:to-emerald-950',
      mood === 'excited' || mood === 'celebratory' ? 'ring-2 ring-emerald-400/50' : ''
    )} aria-hidden="true">
      <svg viewBox="0 0 48 48" className="h-10 w-10" fill="none">
        <path d="M10 23a14 14 0 0 1 28 0" stroke="#2563EB" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M9 22h4v11h-4a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3ZM39 22h-4v11h4a3 3 0 0 0 3-3v-5a3 3 0 0 0-3-3Z" fill="#38BDF8" stroke="#0369A1" strokeWidth="1.5" />
        <path d="M14 24a10 10 0 0 1 20 0v7a10 10 0 0 1-20 0v-7Z" fill="#F8FAFC" stroke="#0F766E" strokeWidth="1.5" />
        <path d="M19 28h.1M29 28h.1" stroke="#0F172A" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M20 33c2.2 2 5.8 2 8 0" stroke="#0F766E" strokeWidth="1.7" strokeLinecap="round" />
        <path d="M34 31c4 0 6 2 6 5v1" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" />
        <circle cx="40" cy="38" r="2" fill="#F97316" />
        <path d="m24 10 1.2 2.4 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4L24 10Z" fill="#F59E0B" />
      </svg>
    </span>
  );
}

const eventLabels: Record<string, string> = {
  wicket: 'Wicket', hat_trick: 'Hat-trick', hat_trick_opportunity: 'Hat-trick chance',
  six_streak: 'Sixes', boundary_streak: 'Boundaries', batter_milestone: 'Milestone',
  bowler_milestone: 'Bowling milestone', innings_complete: 'Innings complete',
  super_over_transition: 'Super over', final_over_pressure: 'Final over',
  required_rate_shift: 'Rate shift', match_complete: 'Match complete',
};

function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
  const ordered = useMemo(() => [...commentary].sort((a, b) => a.eventSequence - b.eventSequence), [commentary]);
  const latest = ordered.at(-1);
  const previous = ordered.slice(0, -1).reverse();

  return (
    <section aria-labelledby="ai-commentary-heading" className="mb-6 overflow-hidden rounded-2xl border border-sky-200 bg-gradient-to-br from-white via-sky-50/70 to-emerald-50/60 shadow-sm dark:border-slate-700 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30">
      <div className="flex items-center justify-between gap-3 border-b border-sky-100 px-4 py-3 dark:border-slate-800 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <CommentatorAvatar mood={latest?.tone} />
          <div className="min-w-0">
            <p id="ai-commentary-heading" className="text-[11px] font-extrabold tracking-[0.16em] text-sky-800 dark:text-sky-300">AI COMMENTATOR</p>
            <p className="mt-0.5 truncate text-xs text-kb-fg-muted">Cricket context, in the moment</p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-kb-border bg-kb-surface/80 px-2.5 py-1 text-[11px] font-semibold text-kb-fg-muted">
          <span className={cn('h-1.5 w-1.5 rounded-full', analyzing ? 'animate-pulse bg-amber-500' : 'bg-emerald-500')} />
          {analyzing ? 'Analyzing' : latest ? 'Live insight' : 'Tracking play'}
        </span>
      </div>

      <div className="px-4 py-4 sm:px-5 sm:py-5" aria-live="polite" aria-atomic="true">
        {latest ? (
          <article key={latest.id} className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-xl text-kb-fg sm:text-2xl">{latest.headline}</h2>
              {eventLabels[latest.trigger] ? (
                <span className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                  latest.category === 'wicket' || latest.category === 'result'
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
                    : latest.category === 'six' || latest.category === 'boundary'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
                      : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200'
                )}>{eventLabels[latest.trigger]}</span>
              ) : null}
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-kb-fg-secondary sm:text-base">“{latest.text}”</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-kb-fg-muted">
              {latest.over > 0 ? <span>Over {latest.over}</span> : null}
              <span>Deliveries {latest.batchStartSequence}–{latest.batchEndSequence}</span>
              <span>{latest.deliveryCount} ball{latest.deliveryCount === 1 ? '' : 's'} reviewed</span>
              <span>Seq {latest.eventSequence}</span>
              {timeLabel(latest.createdAt) ? <time dateTime={latest.createdAt}>{timeLabel(latest.createdAt)}</time> : null}
            </div>
          </article>
        ) : (
          <div className="flex items-start gap-3">
            <div className="min-w-0">
              <h2 className="font-heading text-lg text-kb-fg">Following the match</h2>
              <p className="mt-1 text-sm leading-5 text-kb-fg-secondary">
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
          <details className="mt-4 border-t border-sky-100 pt-3 dark:border-slate-800">
            <summary className="w-fit cursor-pointer text-xs font-semibold text-kb-fg-muted hover:text-kb-primary">
              Earlier commentary ({previous.length})
            </summary>
            <ol className="mt-3 space-y-2.5">
              {previous.map(item => (
                <li key={item.id} className="rounded-xl border border-kb-border bg-kb-surface/75 px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <p className="text-sm font-bold text-kb-fg">{item.headline}</p>
                    <span className="text-[10px] text-kb-fg-muted">Seq {item.eventSequence} · {timeLabel(item.createdAt)}</span>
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
