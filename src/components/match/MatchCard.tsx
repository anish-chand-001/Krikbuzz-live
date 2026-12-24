import Link from 'next/link';
import { ArrowRight, Calendar } from 'lucide-react';
import type { MatchSummary } from '@/types/api';
import { FormatBadge, MatchStatusBadge, isLiveStatus } from '@/components/ui/Badge';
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
    return `(${match.score.overs} ov)`;
  };

  return (
    <Link
      href={`/matches/${encodeURIComponent(match.id)}`}
      className={cn(
        'group flex min-w-0 cursor-pointer flex-col justify-between rounded-xl border bg-kb-surface p-4 transition-all duration-200 hover:shadow-md sm:p-5',
        live
          ? 'border-kb-border-accent hover:border-red-400 dark:hover:border-red-600'
          : 'border-kb-border hover:border-kb-border-strong'
      )}
    >
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <MatchStatusBadge status={match.status} />
          <FormatBadge format={match.format} />
        </div>

        <h3 className="line-clamp-1 text-sm font-semibold text-kb-fg-muted">{match.matchName}</h3>

        <div className="mt-3 space-y-2.5">
          {[teamA, teamB].map((team, idx) =>
            team ? (
              <div key={team.id ?? idx} className="flex items-baseline justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-kb-border bg-kb-elevated font-mono text-[11px] font-bold text-kb-fg">
                    {team.shortName.slice(0, 3).toUpperCase()}
                  </span>
                  <span className="truncate font-semibold text-kb-fg">{team.name}</span>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  {scoreLineForTeam(team.id) ? (
                    <>
                      <span className="font-bold text-kb-fg">{scoreLineForTeam(team.id)}</span>{' '}
                      <span className="text-xs text-kb-fg-muted">{oversForTeam(team.id)}</span>
                    </>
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

      <div className="mt-5 flex items-center justify-between gap-2 border-t border-kb-border pt-3 text-xs text-kb-fg-muted">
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
        <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-kb-primary transition-transform duration-150 group-hover:translate-x-0.5">
          Open
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}
