import Link from 'next/link';
import { cn } from '@/lib/utils/cn';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';

export { Button };

export function MatchCardSkeletonGrid({ count = 3 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
      role="status"
      aria-busy="true"
      aria-label="Loading matches"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="kb-card p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="h-5 w-16 animate-pulse rounded-full bg-kb-elevated motion-reduce:animate-none" />
            <div className="h-5 w-10 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-5 w-32 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
              <div className="h-5 w-16 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
            </div>
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
              <div className="h-5 w-12 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
            </div>
          </div>
          <div className="mt-5 h-4 w-40 animate-pulse rounded bg-kb-elevated motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center justify-center rounded-xl border border-dashed border-kb-border-strong bg-kb-surface px-5 py-10 text-center sm:px-6 sm:py-12"
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-kb-live-bg text-kb-live-ink">
        {icon ?? <Inbox className="h-6 w-6" aria-hidden="true" />}
      </div>
      <h3 className="text-base font-semibold text-kb-fg">{title}</h3>
      <p className="mt-1 max-w-md text-sm leading-6 text-kb-fg-muted">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
  homeLink,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  homeLink?: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-xl border border-kb-danger-border bg-kb-danger-bg px-5 py-10 text-center sm:px-6"
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-kb-danger-border bg-kb-surface text-kb-danger">
        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-kb-danger">{title}</h3>
      <p className="mt-1 max-w-md text-sm leading-6 text-kb-danger">{message}</p>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        {onRetry ? (
          <Button type="button" onClick={onRetry} size="sm">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        ) : null}
        {homeLink ? (
          <Link
            href="/"
            className={cn(
              'inline-flex min-h-[40px] cursor-pointer items-center rounded-lg border border-kb-danger-border bg-kb-surface px-3.5 text-sm font-semibold text-kb-danger transition-colors hover:bg-kb-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg'
            )}
          >
            Back to Match Centre
          </Link>
        ) : null}
      </div>
    </div>
  );
}
