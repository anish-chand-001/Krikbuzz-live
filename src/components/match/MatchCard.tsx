import Link from 'next/link';
import { ArrowRight, Calendar } from 'lucide-react';
import type { MatchSummary } from '@/types/api';
import {
  FormatBadge,
  MatchStatusBadge,
  isCompletedStatus,
  isLiveStatus,
} from '@/components/ui/Badge';
import { cn } from '@/lib/utils/cn';

function formatScheduledTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function MatchCard({ match }: { match: MatchSummary }) {
  const live = isLiveStatus(match.status);
  const completed = isCompletedStatus(match.status);
  const teamA = match.teams[0];
  const teamB = match.teams[1];
  const scheduled = formatScheduledTime(match.scheduledStartAt);

  const scoreLineForTeam = (teamId: string | undefined) => {
    if (!teamId || !match.score) return null;
    if (match.battingTeamId === teamId) {
      return `${match.score.runs}/${match.score.wickets}`;
    }
    return null;
  };

  const oversForTeam = (teamId: string | undefined) => {
    if (!teamId || !match.score || match.battingTeamId !== teamId) return null;
    return `${match.score.overs} ov`;
  };

  return (
    <Link
      href={`/matches/${encodeURIComponent(match.id)}${completed ? '?tab=scorecard' : ''}`}
      className={cn(
        'group flex min-w-0 cursor-pointer touch-manipulation flex-col justify-between overflow-hidden rounded-xl border bg-kb-surface p-3.5 shadow-sm transition-[border-color,box-shadow] duration-150 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg sm:p-4',
        live
          ? 'border-kb-live-border border-l-4 border-l-kb-live hover:border-kb-primary'
          : 'border-kb-border hover:border-kb-border-strong'
      )}
    >
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <MatchStatusBadge status={match.status} />
          <FormatBadge format={match.format} />
        </div>

        <h3 className="line-clamp-2 text-sm font-semibold leading-5 text-kb-fg-muted">
          {match.matchName}
        </h3>

        <div className="mt-3 space-y-2.5">
          {[teamA, teamB].map((team, idx) =>
            team ? (
              <div key={team.id ?? idx} className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-kb-border bg-kb-elevated font-mono text-[11px] font-bold text-kb-fg">
                    {team.shortName.slice(0, 3).toUpperCase()}
                  </span>
                  <span className="truncate text-sm font-semibold text-kb-fg sm:text-base">
                    {team.name}
                  </span>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  {scoreLineForTeam(team.id) ? (
                    <div className="flex flex-col items-end leading-none">
                      <span className="text-lg font-bold text-kb-fg sm:text-xl">
                        {scoreLineForTeam(team.id)}
                      </span>
                      <span className="mt-1 text-[11px] text-kb-fg-muted">
                        {oversForTeam(team.id)}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs text-kb-fg-muted">—</span>
                  )}
                </div>
              </div>
            ) : null
          )}

          {!teamA && !teamB ? (
            <p className="text-sm text-kb-fg-muted">Teams to be confirmed</p>
          ) : null}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-kb-border pt-3 text-xs text-kb-fg-muted">
        <div className="flex min-w-0 items-center gap-1.5 truncate">
          {match.score && live ? (
            <span className="truncate font-medium tabular-nums text-kb-fg-secondary">
              CRR {match.score.runRate.toFixed(2)}
              {match.target !== null ? ` · Target ${match.target}` : ''}
            </span>
          ) : scheduled ? (
            <>
              <Calendar className="h-3.5 w-3.5 shrink-0 text-kb-fg-muted" aria-hidden="true" />
              <span className="truncate">{scheduled}</span>
            </>
          ) : (
            <span>Seq #{match.lastSeq}</span>
          )}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-kb-primary">
          {completed ? 'View scorecard' : 'Open match'}
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </span>
      </div>
    </Link>
  );
}
