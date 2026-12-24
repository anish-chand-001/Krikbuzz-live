'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarClock, Radio, Trophy } from 'lucide-react';
import type { ListMatchesResponse, MatchSummary } from '@/types/api';
import { MatchCard } from '@/components/match/MatchCard';
import {
  isCompletedStatus,
  isLiveStatus,
  isUpcomingStatus,
} from '@/components/ui/Badge';
import { EmptyState, ErrorState, MatchCardSkeletonGrid } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';

const TEXT_LINK =
  'inline-flex min-h-[44px] items-center gap-2 rounded-lg px-3 text-sm font-semibold text-kb-primary transition-colors hover:bg-kb-live-bg hover:text-kb-live-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

export function HomeClient() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await fetch('/api/matches?page=1&pageSize=50', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error?.message || `Match service responded with status ${response.status}.`);
        }
        const data = (await response.json()) as ListMatchesResponse;
        setMatches(Array.isArray(data.matches) ? data.matches : []);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : 'Could not reach the match service.');
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [reloadKey]);

  const groups = useMemo(
    () => ({
      live: matches.filter(match => isLiveStatus(match.status)),
      upcoming: matches.filter(match => isUpcomingStatus(match.status)),
      completed: matches.filter(match => isCompletedStatus(match.status)),
    }),
    [matches]
  );

  return (
    <div className="mx-auto max-w-[1280px] px-3 pb-8 pt-5 sm:px-6 sm:pt-8">
      <header className="flex flex-col gap-4 border-b border-kb-border pb-5 sm:flex-row sm:items-end sm:justify-between sm:pb-7">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-kb-primary">
            <Radio className="h-4 w-4" aria-hidden="true" />
            Krikbuzz Live
          </p>
          <h1 className="mt-1 text-3xl font-bold leading-tight tracking-tight text-kb-fg sm:text-4xl">
            Cricket at a glance
          </h1>
          <p className="mt-2 max-w-2xl text-base leading-6 text-kb-fg-secondary">
            Follow the score, see what is coming up, and open any match for its full live centre.
          </p>
        </div>
        <Link href="/matches" className={cn(TEXT_LINK, 'shrink-0 border border-kb-border-strong')}>
          Browse all matches
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </header>

      <dl className="grid grid-cols-3 border-b border-kb-border py-4 sm:max-w-xl sm:py-5">
        {[
          { label: 'Live', value: groups.live.length, Icon: Radio, color: 'text-kb-live' },
          { label: 'Upcoming', value: groups.upcoming.length, Icon: CalendarClock, color: 'text-kb-info' },
          { label: 'Completed', value: groups.completed.length, Icon: Trophy, color: 'text-kb-success' },
        ].map(({ label, value, Icon, color }) => (
          <div key={label} className="min-w-0 px-1 sm:px-3">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-kb-fg-muted sm:text-sm">
              <Icon className={cn('h-4 w-4 shrink-0', color)} aria-hidden="true" />
              {label}
            </dt>
            <dd className="kb-score mt-1 text-2xl font-bold leading-none text-kb-fg sm:text-3xl">
              {isLoading || error ? '—' : value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-6">
        {isLoading ? (
          <MatchCardSkeletonGrid count={2} />
        ) : error ? (
          <ErrorState
            title="Could not load match activity"
            message={error}
            onRetry={() => setReloadKey(key => key + 1)}
          />
        ) : matches.length === 0 ? (
          <EmptyState
            icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
            title="No matches are listed yet"
            description="Live scores and fixtures will appear here when they are available."
            action={
              <Link href="/matches" className={TEXT_LINK}>
                Open Matches <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            }
          />
        ) : (
          <div className="grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)] lg:gap-10">
            <section aria-labelledby="home-live-heading">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-kb-live-bg text-kb-live-ink">
                    <Radio className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h2 id="home-live-heading" className="text-xl font-bold text-kb-fg sm:text-2xl">
                    On the field
                  </h2>
                  <span className="text-sm tabular-nums text-kb-fg-muted">{groups.live.length}</span>
                </div>
                <Link href="/matches?status=live" className="hidden sm:inline-flex">
                  <span className={TEXT_LINK}>
                    All live <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                </Link>
              </div>
              {groups.live.length ? (
                <div className="grid gap-3">
                  {groups.live.slice(0, 2).map(match => <MatchCard key={match.matchUuid} match={match} />)}
                </div>
              ) : (
                <div className="border-l-2 border-kb-border-strong py-2 pl-4">
                  <p className="font-semibold text-kb-fg">No match is in progress</p>
                  <p className="mt-1 text-sm leading-6 text-kb-fg-secondary">
                    Check the upcoming fixtures or browse the full match list.
                  </p>
                </div>
              )}
            </section>

            <div className="grid content-start gap-8 sm:grid-cols-2 lg:grid-cols-1">
              <section aria-labelledby="home-upcoming-heading">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 id="home-upcoming-heading" className="text-lg font-bold text-kb-fg">
                    Up next
                  </h2>
                  {groups.upcoming.length ? (
                    <Link href="/matches?status=upcoming" className="text-xs font-semibold text-kb-primary underline-offset-2 hover:underline">
                      View fixtures
                    </Link>
                  ) : null}
                </div>
                {groups.upcoming[0] ? (
                  <MatchCard match={groups.upcoming[0]} />
                ) : (
                  <p className="border-l-2 border-kb-border-strong py-2 pl-3 text-sm leading-6 text-kb-fg-secondary">
                    No upcoming fixtures are listed.
                  </p>
                )}
              </section>

              <section aria-labelledby="home-results-heading">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 id="home-results-heading" className="text-lg font-bold text-kb-fg">
                    Completed matches
                  </h2>
                  {groups.completed.length ? (
                    <Link href="/matches?status=completed" className="text-xs font-semibold text-kb-primary underline-offset-2 hover:underline">
                      View results
                    </Link>
                  ) : null}
                </div>
                {groups.completed.length ? (
                  <div className="grid gap-3">
                    {groups.completed.slice(0, 2).map(match => <MatchCard key={match.matchUuid} match={match} />)}
                  </div>
                ) : (
                  <p className="border-l-2 border-kb-border-strong py-2 pl-3 text-sm leading-6 text-kb-fg-secondary">
                    No completed results are listed.
                  </p>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
