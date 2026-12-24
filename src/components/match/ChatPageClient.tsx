'use client';

import { useEffect, useMemo, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { ListMatchesResponse, MatchSummary } from '@/types/api';
import { isLiveStatus } from '@/components/ui/Badge';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { MatchDetailClient } from './MatchDetailClient';

export function ChatPageClient({ initialMatchId }: { initialMatchId: string | null }) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialMatchId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/matches?page=1&pageSize=50', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Match service responded with status ${response.status}.`);
        const data = (await response.json()) as ListMatchesResponse;
        if (!active) return;
        setMatches(Array.isArray(data.matches) ? data.matches : []);
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : 'Could not load matches.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const defaultMatchId = useMemo(
    () => matches.find(match => isLiveStatus(match.status))?.id ?? matches[0]?.id ?? null,
    [matches]
  );

  useEffect(() => {
    if (matches.length === 0) return;
    const initialIsAvailable = initialMatchId && matches.some(match => match.id === initialMatchId);
    setSelectedId(current =>
      current && matches.some(match => match.id === current)
        ? current
        : initialIsAvailable
          ? initialMatchId
          : defaultMatchId
    );
  }, [defaultMatchId, initialMatchId, matches]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-6 sm:py-7">
        <div className="h-8 w-48 animate-pulse rounded-full bg-kb-elevated motion-reduce:animate-none" />
        <div className="h-12 w-full max-w-sm animate-pulse rounded-full bg-kb-elevated motion-reduce:animate-none" />
        <div className="h-52 animate-pulse rounded-2xl bg-kb-elevated motion-reduce:animate-none" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-[720px] px-3 py-10 sm:px-6">
        <ErrorState title="Could not load match chat" message={error} homeLink />
      </div>
    );
  }

  if (matches.length === 0 || !selectedId) {
    return (
      <div className="mx-auto max-w-[720px] px-3 py-10 sm:px-6">
        <EmptyState
          icon={<MessageCircle className="h-6 w-6" aria-hidden="true" />}
          title="No matches available"
          description="A match must be available before predictions, leaderboard and fan chat can open."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1280px] px-3 pb-4 pt-5 sm:px-6 sm:pt-7">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-kb-primary">Community</p>
          <h1 className="text-2xl font-bold tracking-tight text-kb-fg sm:text-3xl">Chat</h1>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor="community-match" className="kb-label shrink-0 text-xs uppercase tracking-wide">
            Match
          </label>
          <select
            id="community-match"
            value={selectedId}
            onChange={event => setSelectedId(event.target.value)}
            className="kb-input min-h-[44px] max-w-[min(62vw,22rem)] rounded-full py-0 sm:max-w-sm"
          >
            {matches.map(match => (
              <option key={match.id} value={match.id}>
                {match.matchName}
              </option>
            ))}
          </select>
        </div>
      </div>
      <MatchDetailClient key={selectedId} matchId={selectedId} view="community" />
    </div>
  );
}
