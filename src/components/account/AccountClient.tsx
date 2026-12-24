'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, LogOut, ShieldCheck, Star, UserRound } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/components/auth/SessionProvider';

interface PointsEntry {
  id: string;
  sourceType: string;
  pointsDelta: number;
  reason: string;
  createdAt: string;
}

interface PointsResponse {
  totalPoints: number;
  entries: PointsEntry[];
}

const LINK_CLASS =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-kb-border-strong px-4 text-sm font-semibold text-kb-fg transition-colors hover:bg-kb-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

export function AccountClient() {
  const router = useRouter();
  const { user, isLoading, error: sessionError, clearUser } = useSession();
  const [points, setPoints] = useState<PointsResponse | null>(null);
  const [isPointsLoading, setIsPointsLoading] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pointsError, setPointsError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadPoints = async () => {
      if (!user) {
        setPoints(null);
        setPointsError(null);
        return;
      }
      setIsPointsLoading(true);
      setPointsError(null);
      try {
        const response = await fetch('/api/users/me/points?limit=20', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) {
          setPoints(null);
          setPointsError('Your points history is temporarily unavailable.');
          return;
        }
        setPoints((await response.json()) as PointsResponse);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setPointsError(cause instanceof Error ? cause.message : 'Your points history is temporarily unavailable.');
      } finally {
        if (!controller.signal.aborted) setIsPointsLoading(false);
      }
    };
    void loadPoints();
    return () => controller.abort();
  }, [user]);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
      if (!response.ok) throw new Error('Sign out failed. Please try again.');
      clearUser();
      setPoints(null);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign out failed. Please try again.');
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1040px] px-3 py-5 sm:px-6 sm:py-8">
      <header className="mb-6 border-b border-kb-border pb-5 sm:mb-8 sm:pb-6">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-kb-primary">
          <UserRound className="h-4 w-4" aria-hidden="true" />
          Your Krikbuzz Live account
        </p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-kb-fg sm:text-4xl">Account</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-kb-fg-secondary sm:text-base">
          View your account details and points earned from match predictions.
        </p>
      </header>

      {isLoading ? (
        <div role="status" aria-label="Loading account" aria-busy="true" className="grid gap-4 md:grid-cols-2">
          <div className="h-48 animate-pulse rounded-xl border border-kb-border bg-kb-surface motion-reduce:animate-none" />
          <div className="h-48 animate-pulse rounded-xl border border-kb-border bg-kb-surface motion-reduce:animate-none" />
        </div>
      ) : sessionError && !user ? (
        <ErrorState title="Could not load your account" message={sessionError} />
      ) : !user ? (
        <div className="max-w-xl">
          <EmptyState
            icon={<UserRound className="h-6 w-6" aria-hidden="true" />}
            title="Sign in to view your account"
            description="Your account shows the profile details and prediction points tied to your session."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Link href="/login" className={cn(LINK_CLASS, 'border-transparent bg-kb-primary text-kb-on-primary hover:bg-kb-primary-hover')}>
                  Sign in <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link href="/signup" className={LINK_CLASS}>Create account</Link>
              </div>
            }
          />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-8">
          <section aria-labelledby="account-profile-heading" className="kb-card p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-kb-elevated text-kb-fg-secondary">
                  <UserRound className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h2 id="account-profile-heading" className="text-lg font-bold text-kb-fg">Profile</h2>
                  <p className="text-sm text-kb-fg-muted">Account details</p>
                </div>
              </div>
              <span className="rounded-full border border-kb-border-strong bg-kb-elevated px-2.5 py-1 text-xs font-semibold capitalize text-kb-fg-secondary">
                {user.role}
              </span>
            </div>

            <dl className="divide-y divide-kb-border">
              <div className="py-3">
                <dt className="text-xs font-semibold text-kb-fg-muted">Name</dt>
                <dd className="mt-1 break-words text-sm font-semibold text-kb-fg">{user.name}</dd>
              </div>
              <div className="py-3">
                <dt className="text-xs font-semibold text-kb-fg-muted">Email</dt>
                <dd className="mt-1 break-all text-sm font-semibold text-kb-fg">{user.email}</dd>
              </div>
            </dl>

            {user.role === 'admin' ? (
              <Link href="/admin" className={cn(LINK_CLASS, 'mt-4 w-full')}>
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Open Admin Console
              </Link>
            ) : null}

            {error ? <Alert variant="danger" role="alert" className="mt-4">{error}</Alert> : null}
            <Button
              type="button"
              variant="secondary"
              size="md"
              loading={isLoggingOut}
              loadingText="Signing out"
              onClick={() => void handleLogout()}
              className="mt-4 w-full"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </Button>
          </section>

          <section aria-labelledby="account-points-heading" className="kb-card min-w-0 p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3 border-b border-kb-border pb-4">
              <div>
                <p className="text-sm font-semibold text-kb-accent">Prediction activity</p>
                <h2 id="account-points-heading" className="mt-0.5 text-xl font-bold text-kb-fg">Points</h2>
              </div>
              <div className="flex items-center gap-2 text-right">
                <Star className="h-5 w-5 text-kb-accent" aria-hidden="true" />
                <span className="kb-score text-2xl font-bold text-kb-fg">
                  {points ? points.totalPoints : '—'}
                </span>
              </div>
            </div>
            {pointsError ? <Alert variant="warning" role="status">{pointsError}</Alert> : null}
            {isPointsLoading ? (
              <div role="status" aria-label="Loading points history" className="space-y-3">
                <div className="h-12 animate-pulse rounded-lg bg-kb-elevated motion-reduce:animate-none" />
                <div className="h-12 animate-pulse rounded-lg bg-kb-elevated motion-reduce:animate-none" />
              </div>
            ) : !pointsError && points?.entries.length === 0 ? (
              <EmptyState
                title="No points activity yet"
                description="Points from settled over predictions will appear here."
              />
            ) : points?.entries.length ? (
              <ul className="divide-y divide-kb-border">
                {points.entries.map(entry => (
                  <li key={entry.id} className="flex items-start justify-between gap-3 py-3 first:pt-0">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-kb-fg">{entry.reason}</p>
                      <p className="mt-1 text-xs text-kb-fg-muted">
                        {entry.sourceType.replaceAll('_', ' ')} ·{' '}
                        {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span className={cn('kb-score shrink-0 text-sm font-bold', entry.pointsDelta >= 0 ? 'text-kb-success' : 'text-kb-danger')}>
                      {entry.pointsDelta > 0 ? '+' : ''}{entry.pointsDelta}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}
