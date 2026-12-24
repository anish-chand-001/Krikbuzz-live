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

const BADGE_BASE =
  'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase leading-none tracking-wide';

export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn('relative inline-flex h-1.5 w-1.5', className)} aria-hidden="true">
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60 motion-reduce:hidden" />
      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

export function MatchStatusBadge({ status }: { status: MatchStatus }) {
  if (status === 'live' || status === 'super_over_in_progress') {
    return (
      <span className={cn(BADGE_BASE, 'bg-kb-live text-kb-on-primary')}>
        {status === 'super_over_in_progress' ? (
          <Radio className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <LiveDot />
        )}
        {status === 'super_over_in_progress' ? 'Super Over' : 'Live'}
      </span>
    );
  }
  if (status === 'innings_break' || status === 'super_over_pending') {
    return (
      <span className={cn(BADGE_BASE, 'border border-kb-warning-border bg-kb-warning-bg text-kb-warning')}>
        <Timer className="h-3.5 w-3.5" aria-hidden="true" />
        {status === 'innings_break' ? 'Innings Break' : 'Super Over Soon'}
      </span>
    );
  }
  if (status === 'interrupted') {
    return (
      <span className={cn(BADGE_BASE, 'border border-kb-warning-border bg-kb-warning-bg text-kb-warning')}>
        <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
        Interrupted
      </span>
    );
  }
  if (isUpcomingStatus(status)) {
    const label =
      status === 'toss_completed' ? 'Toss Done' : status === 'ready' ? 'Ready' : 'Upcoming';
    return (
      <span className={cn(BADGE_BASE, 'border border-kb-border bg-kb-elevated text-kb-fg-secondary')}>
        <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </span>
    );
  }
  const label =
    status === 'abandoned' ? 'Abandoned' : status === 'no_result' ? 'No Result' : 'Completed';
  return (
    <span className={cn(BADGE_BASE, 'border border-kb-success-border bg-kb-success-bg text-kb-success')}>
      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}

export function FormatBadge({ format, className }: { format: MatchFormat; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border border-kb-border-strong bg-kb-elevated px-2 py-1 font-mono text-[11px] font-semibold uppercase leading-none text-kb-fg-secondary',
        className
      )}
    >
      {format.toUpperCase()}
    </span>
  );
}
