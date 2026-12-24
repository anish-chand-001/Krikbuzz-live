import Link from 'next/link';
import { cn } from '@/lib/utils/cn';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  return (
    <button
      className={cn(
        'inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-lg font-semibold transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kb-primary disabled:cursor-not-allowed disabled:opacity-60',
        variant === 'primary' && 'bg-kb-primary text-white hover:bg-kb-primary-hover',
        variant === 'secondary' &&
          'border border-kb-border-strong bg-kb-surface text-kb-fg hover:bg-kb-elevated',
        variant === 'ghost' && 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg',
        size === 'sm' && 'px-3 py-1.5 text-sm',
        size === 'md' && 'px-4 py-2 text-sm',
        size === 'lg' && 'px-6 py-3 text-base',
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function MatchCardSkeletonGrid({ count = 3 }: { count?: number }) {
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
      role="status"
      aria-busy="true"
      aria-label="Loading matches"
    >
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-kb-border bg-kb-surface p-5 shadow-sm"
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="h-5 w-16 animate-pulse rounded-full bg-kb-elevated" />
            <div className="h-4 w-10 animate-pulse rounded bg-kb-elevated" />
          </div>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-5 w-32 animate-pulse rounded bg-kb-elevated" />
              <div className="h-5 w-16 animate-pulse rounded bg-kb-elevated" />
            </div>
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 animate-pulse rounded bg-kb-elevated" />
              <div className="h-5 w-12 animate-pulse rounded bg-kb-elevated" />
            </div>
          </div>
          <div className="mt-5 h-4 w-40 animate-pulse rounded bg-kb-elevated" />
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
      className="flex flex-col items-center justify-center rounded-xl border border-dashed border-kb-border-strong bg-kb-surface px-6 py-12 text-center"
    >
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-kb-primary dark:bg-red-950/60 dark:text-red-300">
        {icon ?? <Inbox className="h-6 w-6" aria-hidden="true" />}
      </div>
      <h3 className="text-base font-semibold text-kb-fg">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-kb-fg-muted">{description}</p>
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
      className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50/80 px-6 py-10 text-center dark:border-red-900/70 dark:bg-red-950/40"
    >
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-red-100 text-kb-primary dark:bg-red-900/60 dark:text-red-200">
        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-red-900 dark:text-red-100">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-red-800 dark:text-red-200">{message}</p>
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
            className="inline-flex min-h-[38px] items-center rounded-lg border border-red-300 bg-kb-surface px-3 py-1.5 text-sm font-semibold text-red-900 transition-colors hover:bg-red-50 dark:border-red-800 dark:text-red-200 dark:hover:bg-red-950"
          >
            Back to Match Centre
          </Link>
        ) : null}
      </div>
    </div>
  );
}
