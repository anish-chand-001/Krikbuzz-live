'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarClock, CheckCircle2, Radio, RefreshCw, Trophy } from 'lucide-react';
import type { ListMatchesResponse, MatchFormat, MatchSummary } from '@/types/api';
import { MatchCard } from './MatchCard';
import {
  isCompletedStatus,
  isLiveStatus,
  isUpcomingStatus,
} from '@/components/ui/Badge';
import { Button, EmptyState, ErrorState, MatchCardSkeletonGrid } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';

const FORMAT_FILTERS: Array<{ value: MatchFormat | 'all'; label: string }> = [
  { value: 'all', label: 'All formats' },
  { value: 't10', label: 'T10' },
  { value: 't20', label: 'T20' },
  { value: 'odi', label: 'ODI' },
  { value: 't50', label: 'T50' },
  { value: 'test', label: 'Test' },
];

type SectionFilter = 'all' | 'live' | 'upcoming' | 'completed';

export function MatchCentreClient() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formatFilter, setFormatFilter] = useState<MatchFormat | 'all'>('all');
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>('all');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const loadMatches = useCallback(async (selectedFormat: MatchFormat | 'all') => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: '1', pageSize: '50' });
      if (selectedFormat !== 'all') params.set('format', selectedFormat);
      const res = await fetch(`/api/matches?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          body?.error?.message || `Match service responded with status ${res.status}.`
        );
      }
      const data = (await res.json()) as ListMatchesResponse;
      setMatches(Array.isArray(data.matches) ? data.matches : []);
      setLastUpdated(new Date());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not reach the match service. Please try again.'
      );
      setMatches([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMatches(formatFilter);
  }, [formatFilter, loadMatches]);

  const { liveMatches, upcomingMatches, completedMatches, interruptedMatches } = useMemo(
    () => ({
      liveMatches: matches.filter(m => isLiveStatus(m.status)),
      upcomingMatches: matches.filter(m => isUpcomingStatus(m.status)),
      completedMatches: matches.filter(m => isCompletedStatus(m.status)),
      interruptedMatches: matches.filter(m => m.status === 'interrupted'),
    }),
    [matches]
  );

  const showLive = sectionFilter === 'all' || sectionFilter === 'live';
  const showUpcoming = sectionFilter === 'all' || sectionFilter === 'upcoming';
  const showCompleted = sectionFilter === 'all' || sectionFilter === 'completed';

  return (
    <div className="mx-auto max-w-[1280px] px-3 py-6 sm:px-6 sm:py-10">
      {/* Broadcast Header */}
      <section className="kb-hero mb-6 rounded-2xl border border-kb-border-accent p-5 sm:mb-8 sm:p-8">
        <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-kb-primary">
              <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Authoritative Match Centre
            </p>
            <h1 className="mt-1.5 font-heading text-3xl tracking-wide text-kb-fg sm:text-5xl">
              Live Cricket Scores &amp; Fixtures
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-kb-fg-secondary sm:text-base">
              Track live innings, overs, run rates, and ball-by-ball replay directly from the
              Krikbuzz Live PostgreSQL match ledger.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadMatches(formatFilter)}
              disabled={isLoading}
            >
              <RefreshCw
                className={cn('h-4 w-4', isLoading && 'animate-spin')}
                aria-hidden="true"
              />
              Refresh
            </Button>
            <Link
              href="/signup"
              className="inline-flex min-h-[38px] cursor-pointer items-center rounded-lg bg-kb-primary px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-kb-primary-hover"
            >
              Create fan account
            </Link>
          </div>
        </div>

        {/* Summary Counters */}
        <div className="mt-6 grid grid-cols-3 gap-2 border-t border-kb-border pt-5 sm:max-w-md sm:gap-4">
          <div className="rounded-lg bg-kb-surface/70 p-2.5 sm:bg-transparent sm:p-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-kb-fg-muted sm:text-xs">
              Live
            </p>
            <p className="font-heading text-2xl tabular-nums text-kb-primary sm:text-3xl">
              {isLoading ? '–' : liveMatches.length}
            </p>
          </div>
          <div className="rounded-lg bg-kb-surface/70 p-2.5 sm:bg-transparent sm:p-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-kb-fg-muted sm:text-xs">
              Upcoming
            </p>
            <p className="font-heading text-2xl tabular-nums text-kb-fg sm:text-3xl">
              {isLoading ? '–' : upcomingMatches.length}
            </p>
          </div>
          <div className="rounded-lg bg-kb-surface/70 p-2.5 sm:bg-transparent sm:p-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-kb-fg-muted sm:text-xs">
              Completed
            </p>
            <p className="font-heading text-2xl tabular-nums text-kb-fg sm:text-3xl">
              {isLoading ? '–' : completedMatches.length}
            </p>
          </div>
        </div>
      </section>

      {/* Filters Toolbar */}
      <div className="mb-6 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by match status"
        >
          {(
            [
              { value: 'all', label: 'All' },
              { value: 'live', label: 'Live' },
              { value: 'upcoming', label: 'Upcoming' },
              { value: 'completed', label: 'Completed' },
            ] as const
          ).map(tab => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setSectionFilter(tab.value)}
              aria-pressed={sectionFilter === tab.value}
              className={cn(
                'min-h-[36px] cursor-pointer rounded-full px-3.5 py-1 text-sm font-semibold transition-colors duration-150',
                sectionFilter === tab.value
                  ? 'bg-kb-primary text-white'
                  : 'border border-kb-border-strong bg-kb-surface text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <label
            htmlFor="format-filter"
            className="text-xs font-semibold uppercase text-kb-fg-muted"
          >
            Format
          </label>
          <select
            id="format-filter"
            value={formatFilter}
            onChange={e => setFormatFilter(e.target.value as MatchFormat | 'all')}
            className="min-h-[38px] flex-1 cursor-pointer rounded-lg border border-kb-border-strong bg-kb-input py-1.5 pl-3 pr-8 text-sm font-medium text-kb-fg focus:border-kb-primary focus:ring-kb-primary sm:flex-none"
          >
            {FORMAT_FILTERS.map(f => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Content States */}
      {isLoading ? (
        <MatchCardSkeletonGrid count={3} />
      ) : error ? (
        <ErrorState
          title="Could not load matches"
          message={error}
          onRetry={() => void loadMatches(formatFilter)}
        />
      ) : matches.length === 0 ? (
        <EmptyState
          icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
          title={
            formatFilter === 'all'
              ? 'No matches scheduled yet'
              : `No ${formatFilter.toUpperCase()} matches found`
          }
          description={
            formatFilter === 'all'
              ? 'There are currently no live, upcoming, or completed matches in the database. Once fixtures are scheduled or a match begins, they will appear here automatically.'
              : 'Try switching the format filter back to "All formats" to view every available match.'
          }
          action={
            formatFilter !== 'all' ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setFormatFilter('all')}>
                Show all formats
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadMatches('all')}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Check again
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-8 sm:space-y-10">
          {showLive && (liveMatches.length > 0 || sectionFilter === 'live') ? (
            <section id="live-matches" aria-labelledby="heading-live">
              <div className="mb-4 flex items-center gap-2">
                <Radio className="h-5 w-5 text-kb-primary" aria-hidden="true" />
                <h2 id="heading-live" className="font-heading text-2xl tracking-wide text-kb-fg">
                  Live Matches
                </h2>
                <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-kb-primary dark:bg-red-950/70 dark:text-red-300">
                  {liveMatches.length}
                </span>
              </div>
              {liveMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {liveMatches.map(match => (
                    <MatchCard key={match.matchUuid} match={match} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No live matches right now"
                  description="Check the upcoming schedule or browse completed results below."
                />
              )}
            </section>
          ) : null}

          {showLive && interruptedMatches.length > 0 ? (
            <section aria-labelledby="heading-interrupted">
              <h2
                id="heading-interrupted"
                className="mb-4 font-heading text-2xl tracking-wide text-kb-fg"
              >
                Interrupted
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {interruptedMatches.map(match => (
                  <MatchCard key={match.matchUuid} match={match} />
                ))}
              </div>
            </section>
          ) : null}

          {showUpcoming && (upcomingMatches.length > 0 || sectionFilter === 'upcoming') ? (
            <section id="upcoming-matches" aria-labelledby="heading-upcoming">
              <div className="mb-4 flex items-center gap-2">
                <CalendarClock className="h-5 w-5 text-kb-fg-muted" aria-hidden="true" />
                <h2
                  id="heading-upcoming"
                  className="font-heading text-2xl tracking-wide text-kb-fg"
                >
                  Upcoming Matches
                </h2>
                <span className="rounded-full bg-kb-elevated px-2 py-0.5 text-xs font-semibold tabular-nums text-kb-fg-secondary">
                  {upcomingMatches.length}
                </span>
              </div>
              {upcomingMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {upcomingMatches.map(match => (
                    <MatchCard key={match.matchUuid} match={match} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No upcoming matches scheduled"
                  description="New fixtures will appear here once published."
                />
              )}
            </section>
          ) : null}

          {showCompleted && (completedMatches.length > 0 || sectionFilter === 'completed') ? (
            <section id="completed-matches" aria-labelledby="heading-completed">
              <div className="mb-4 flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h2
                  id="heading-completed"
                  className="font-heading text-2xl tracking-wide text-kb-fg"
                >
                  Completed Results
                </h2>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">
                  {completedMatches.length}
                </span>
              </div>
              {completedMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {completedMatches.map(match => (
                    <MatchCard key={match.matchUuid} match={match} />
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="No completed matches yet"
                  description="Final scores and results will appear here once matches finish."
                />
              )}
            </section>
          ) : null}
        </div>
      )}

      {lastUpdated ? (
        <p className="mt-8 text-right text-xs text-kb-fg-muted">
          Last checked {lastUpdated.toLocaleTimeString()}
        </p>
      ) : null}
    </div>
  );
}
