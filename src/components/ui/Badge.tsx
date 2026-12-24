import { cn } from '@/lib/utils/cn';
import type { MatchFormat, MatchStatus } from '@/types/api';
import { CalendarClock, CheckCircle2, CloudRain, Radio, Timer } from 'lucide-react';

export function isLiveStatus(status: MatchStatus): boolean {
  return (
    status === 'live' ||
    status === 'innings_break' ||
    status === 'super_over_in_progress' ||
    status === 'super_over_pending'
  );
}

export function isUpcomingStatus(status: MatchStatus): boolean {
  return status === 'scheduled' || status === 'ready' || status === 'toss_completed';
}

export function isCompletedStatus(status: MatchStatus): boolean {
  return status === 'completed' || status === 'abandoned' || status === 'no_result';
}

export function MatchStatusBadge({ status }: { status: MatchStatus }) {
  if (status === 'live' || status === 'super_over_in_progress') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-kb-primary px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-white">
        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
        {status === 'super_over_in_progress' ? 'Super Over' : 'Live'}
      </span>
    );
  }
  if (status === 'innings_break' || status === 'super_over_pending') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-900 dark:bg-amber-950/70 dark:text-amber-200">
        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
        {status === 'innings_break' ? 'Innings Break' : 'Super Over Soon'}
      </span>
    );
  }
  if (status === 'interrupted') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-amber-900 dark:bg-amber-950/70 dark:text-amber-200">
        <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
        Interrupted
      </span>
    );
  }
  if (isUpcomingStatus(status)) {
    const label =
      status === 'toss_completed' ? 'Toss Done' : status === 'ready' ? 'Ready' : 'Upcoming';
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-kb-elevated px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-kb-fg-secondary">
        <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </span>
    );
  }
  const label =
    status === 'abandoned' ? 'Abandoned' : status === 'no_result' ? 'No Result' : 'Completed';
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}

export function FormatBadge({ format, className }: { format: MatchFormat; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded border border-kb-border-strong bg-kb-elevated px-2 py-0.5 font-mono text-xs font-semibold uppercase text-kb-fg-secondary',
        className
      )}
    >
      {format.toUpperCase()}
    </span>
  );
}
