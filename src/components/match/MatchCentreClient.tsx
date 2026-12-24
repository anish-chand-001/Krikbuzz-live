'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CalendarClock,
  CheckCircle2,
  Radio,
  RefreshCw,
  Trophy,
} from 'lucide-react';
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

const STATUS_TABS = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'completed', label: 'Results' },
] as const;

type SectionFilter = (typeof STATUS_TABS)[number]['value'];

export function MatchCentreClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const rawStatus = searchParams.get('status');
  const sectionFilter: SectionFilter = STATUS_TABS.some(tab => tab.value === rawStatus)
    ? (rawStatus as SectionFilter)
    : 'all';
  const rawFormat = searchParams.get('format');
  const formatFilter: MatchFormat | 'all' = FORMAT_FILTERS.some(item => item.value === rawFormat)
    ? (rawFormat as MatchFormat | 'all')
    : 'all';

  const updateFilters = (next: { status?: SectionFilter; format?: MatchFormat | 'all' }) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next.status) {
      if (next.status === 'all') params.delete('status');
      else params.set('status', next.status);
    }
    if (next.format) {
      if (next.format === 'all') params.delete('format');
      else params.set('format', next.format);
    }
    const query = params.toString();
    router.push(`/matches${query ? `?${query}` : ''}`, { scroll: false });
  };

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
    const handleHeaderRefresh = (event: Event) => {
      const refreshEvent = event as CustomEvent<{ complete?: () => void }>;
      void loadMatches(formatFilter).finally(() => refreshEvent.detail?.complete?.());
    };
    window.addEventListener('krikbuzz:refresh-matches', handleHeaderRefresh);
    return () => window.removeEventListener('krikbuzz:refresh-matches', handleHeaderRefresh);
  }, [formatFilter, loadMatches]);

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
    <div id="matches" className="mx-auto max-w-[1280px] px-3 py-5 sm:px-6 sm:py-8">
      <header className="mb-6 flex flex-col gap-4 border-b border-kb-border pb-5 sm:mb-7 sm:flex-row sm:items-end sm:justify-between sm:pb-6">
        <div>
          <p className="text-sm font-semibold text-kb-primary">Match directory</p>
          <h1 className="mt-1 text-3xl font-bold leading-tight tracking-tight text-kb-fg sm:text-4xl">
            Matches
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-kb-fg-secondary sm:text-base">
            Filter live play, upcoming fixtures, and completed scorecards by match status and format.
          </p>
        </div>
      </header>

      {/* Filters toolbar */}
      <div className="mb-5 flex flex-col gap-3 sm:mb-7 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="relative grid w-full grid-cols-4 overflow-hidden rounded-full border border-kb-border-strong bg-kb-elevated p-1.5 sm:w-[440px]"
          role="group"
          aria-label="Filter by match status"
        >
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 inset-y-1.5">
            <span
              className="block h-full w-1/4 rounded-full bg-kb-surface shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none"
              style={{ transform: `translateX(${STATUS_TABS.findIndex(tab => tab.value === sectionFilter) * 100}%)` }}
            />
          </span>
          {STATUS_TABS.map(tab => (
            <button
              key={tab.value}
              type="button"
              onClick={() => updateFilters({ status: tab.value })}
              aria-pressed={sectionFilter === tab.value}
              className={cn(
                'relative z-10 inline-flex min-h-[44px] min-w-0 cursor-pointer touch-manipulation items-center justify-center whitespace-nowrap rounded-full px-2 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring sm:px-3',
                sectionFilter === tab.value
                  ? 'text-kb-primary'
                  : 'text-kb-fg-secondary hover:text-kb-fg'
              )}
            >
              <span>{tab.label}</span>
              <span className="ml-1 text-xs tabular-nums text-kb-fg-muted">
                {isLoading
                  ? '—'
                  : tab.value === 'live'
                    ? liveMatches.length + interruptedMatches.length
                    : tab.value === 'upcoming'
                      ? upcomingMatches.length
                      : tab.value === 'completed'
                        ? completedMatches.length
                        : matches.length}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <label htmlFor="format-filter" className="kb-label shrink-0 text-xs uppercase tracking-wide">
            Format
          </label>
          <select
            id="format-filter"
            value={formatFilter}
            onChange={e => updateFilters({ format: e.target.value as MatchFormat | 'all' })}
            className="kb-input min-h-[44px] flex-1 py-0 sm:flex-none sm:py-0"
          >
            {FORMAT_FILTERS.map(f => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Content states */}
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
            sectionFilter !== 'all'
              ? `No ${sectionFilter} matches found`
              : formatFilter === 'all'
              ? 'No matches scheduled yet'
              : `No ${formatFilter.toUpperCase()} matches found`
          }
          description={
            sectionFilter !== 'all'
              ? `There are no ${sectionFilter} matches in the selected format. Try another status or format.`
              : formatFilter === 'all'
              ? 'There are currently no live, upcoming, or completed matches in the database. Once fixtures are scheduled or a match begins, they will appear here automatically.'
              : 'Try switching the format filter back to "All formats" to view every available match.'
          }
          action={
            formatFilter !== 'all' || sectionFilter !== 'all' ? (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => updateFilters({ format: 'all', status: 'all' })}
              >
                Clear filters
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void loadMatches('all')}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Check again
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-7 sm:space-y-9">
          {showLive && (liveMatches.length > 0 || sectionFilter === 'live') ? (
            <section id="live-matches" aria-labelledby="heading-live" className="scroll-mt-20">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-kb-live-bg text-kb-live-ink">
                  <Radio className="h-4 w-4" aria-hidden="true" />
                </span>
                <h2 id="heading-live" className="kb-section-title">
                  Live Matches
                </h2>
                <span className="rounded-full bg-kb-live-bg px-2 py-0.5 text-xs font-semibold tabular-nums text-kb-live-ink">
                  {liveMatches.length}
                </span>
              </div>
              {liveMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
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
              <div className="mb-4 flex items-center gap-2.5">
                <h2 id="heading-interrupted" className="kb-section-title">
                  Interrupted
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                {interruptedMatches.map(match => (
                  <MatchCard key={match.matchUuid} match={match} />
                ))}
              </div>
            </section>
          ) : null}

          {showUpcoming && (upcomingMatches.length > 0 || sectionFilter === 'upcoming') ? (
            <section id="upcoming-matches" aria-labelledby="heading-upcoming" className="scroll-mt-20">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-kb-elevated text-kb-fg-secondary">
                  <CalendarClock className="h-4 w-4" aria-hidden="true" />
                </span>
                <h2 id="heading-upcoming" className="kb-section-title">
                  Upcoming Matches
                </h2>
                <span className="rounded-full bg-kb-elevated px-2 py-0.5 text-xs font-semibold tabular-nums text-kb-fg-secondary">
                  {upcomingMatches.length}
                </span>
              </div>
              {upcomingMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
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
            <section id="completed-matches" aria-labelledby="heading-completed" className="scroll-mt-20">
              <div className="mb-4 flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-kb-success-bg text-kb-success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <h2 id="heading-completed" className="kb-section-title">
                  Results
                </h2>
                <span className="rounded-full bg-kb-success-bg px-2 py-0.5 text-xs font-semibold tabular-nums text-kb-success">
                  {completedMatches.length}
                </span>
              </div>
              {completedMatches.length > 0 ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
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
        <p className="mt-7 text-right text-xs text-kb-fg-muted" role="status" aria-live="polite">
          Last checked {lastUpdated.toLocaleTimeString()}
        </p>
      ) : null}
    </div>
  );
}
