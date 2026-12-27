'use client';

import Link from 'next/link';
import {
  AlertCircle,
  ExternalLink,
  History,
  Loader2,
  Play,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { useSession } from '@/components/auth/SessionProvider';
import { cn } from '@/lib/utils/cn';
import type { DemoSessionView } from '@/server/demo/demo-session.schemas';

type ModalView = 'none' | 'start' | 'panel' | 'confirm-stop' | 'confirm-restart' | 'history';

interface DemoStatusPayload {
  active: DemoSessionView | null;
  latest: DemoSessionView | null;
  demoMatchAvailable: boolean;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'running':
      return 'Running';
    case 'starting':
      return 'Starting';
    case 'stopping':
      return 'Stopping';
    case 'stopped':
      return 'Stopped';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    default:
      return status;
  }
}

export function DemoModeControl() {
  const { user } = useSession();
  const isAdmin = user?.role === 'admin';
  const titleId = useId();

  const [status, setStatus] = useState<DemoStatusPayload>({
    active: null,
    latest: null,
    demoMatchAvailable: true,
  });
  const [history, setHistory] = useState<DemoSessionView[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [modal, setModal] = useState<ModalView>('none');
  const [pendingAction, setPendingAction] = useState<'starting' | 'stopping' | 'restarting' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/admin/demo-session', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as DemoStatusPayload;
      setStatus(data);
    } catch {
      // Transient fetch error — preserve last known state cleanly
    }
  }, [isAdmin]);

  const loadHistory = useCallback(async () => {
    if (!isAdmin) return;
    setHistoryLoading(true);
    try {
      const res = await fetch('/api/admin/demo-session/history?limit=15', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        setErrorMsg('Unable to load demo session history.');
        return;
      }
      const data = (await res.json()) as { sessions?: DemoSessionView[] };
      setHistory(Array.isArray(data.sessions) ? data.sessions : []);
    } catch {
      setErrorMsg('Unable to load demo session history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [isAdmin]);

  const hasActiveSession = Boolean(status.active);

  useEffect(() => {
    if (!isAdmin) return;
    void loadStatus();
    const intervalMs = hasActiveSession ? 5000 : 15000;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isAdmin, loadStatus, hasActiveSession]);

  useEffect(() => {
    if (!isAdmin) return;
    const handleRealtime = () => {
      void loadStatus();
    };
    window.addEventListener('krikbuzz:demo-session-event', handleRealtime);
    return () => window.removeEventListener('krikbuzz:demo-session-event', handleRealtime);
  }, [isAdmin, loadStatus]);

  useEffect(() => {
    if (modal === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pendingAction) {
        setModal('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal, pendingAction]);

  // Never render admin controls for anonymous users or fans
  if (!isAdmin) {
    return null;
  }

  const active = status.active;
  const latest = status.latest;
  const isBusy = pendingAction !== null;

  const openHistory = () => {
    setErrorMsg(null);
    setModal('history');
    void loadHistory();
  };

  const handleStart = async () => {
    if (isBusy) return;
    setErrorMsg(null);
    setPendingAction('starting');
    try {
      const idempotencyKey = `start-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await fetch('/api/admin/demo-session/start', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error?.message || 'Unable to start demo session.');
        return;
      }
      if (data.session) {
        setStatus(prev => ({
          ...prev,
          active: data.session as DemoSessionView,
          latest: data.session as DemoSessionView,
        }));
      } else {
        await loadStatus();
      }
      setModal('panel');
    } catch {
      setErrorMsg('Network error while starting demo session.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleStop = async () => {
    if (isBusy) return;
    setErrorMsg(null);
    setPendingAction('stopping');
    try {
      const res = await fetch('/api/admin/demo-session/stop', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(active ? { sessionId: active.id } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error?.message || 'Unable to stop demo session.');
        return;
      }
      if (data.session) {
        setStatus(prev => ({
          ...prev,
          active: null,
          latest: data.session as DemoSessionView,
        }));
      } else {
        await loadStatus();
      }
      setModal('none');
    } catch {
      setErrorMsg('Network error while stopping demo session.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleRestart = async () => {
    if (isBusy) return;
    setErrorMsg(null);
    setPendingAction('restarting');
    try {
      const idempotencyKey = `restart-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await fetch('/api/admin/demo-session/restart', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.error?.message || 'Unable to restart demo session.');
        return;
      }
      if (data.session) {
        setStatus(prev => ({
          ...prev,
          active: data.session as DemoSessionView,
          latest: data.session as DemoSessionView,
        }));
      } else {
        await loadStatus();
      }
      setModal('panel');
    } catch {
      setErrorMsg('Network error while restarting demo session.');
    } finally {
      setPendingAction(null);
    }
  };

  const handleTriggerClick = () => {
    setErrorMsg(null);
    if (active) {
      setModal('panel');
      void loadStatus();
    } else {
      setModal('start');
    }
  };

  const triggerLabel =
    pendingAction === 'starting'
      ? 'Starting Demo...'
      : pendingAction === 'stopping'
        ? 'Stopping Demo...'
        : pendingAction === 'restarting'
          ? 'Restarting...'
          : active
            ? 'DEMO LIVE'
            : latest?.status === 'stopped' || latest?.status === 'completed'
              ? 'Start Demo Again'
              : 'Demo Mode';

  return (
    <>
      <button
        type="button"
        onClick={handleTriggerClick}
        disabled={isBusy}
        data-testid="demo-mode-trigger"
        aria-label={active ? 'Manage live demo session' : 'Open demo mode dialog'}
        className={cn(
          'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg disabled:cursor-wait disabled:opacity-75 sm:px-3',
          active
            ? 'border-kb-primary bg-kb-live-bg text-kb-live-ink hover:opacity-90'
            : latest?.status === 'failed'
              ? 'border-kb-primary/60 bg-kb-surface text-kb-primary hover:bg-kb-elevated'
              : 'border-kb-border-strong bg-kb-surface text-kb-fg hover:bg-kb-elevated'
        )}
      >
        {isBusy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        ) : active ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-kb-primary" aria-hidden="true" />
        ) : latest?.status === 'failed' ? (
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className={cn('whitespace-nowrap', !active && 'hidden sm:inline')}>
          {triggerLabel}
        </span>
      </button>

      {modal !== 'none' ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={e => {
            if (e.target === e.currentTarget && !isBusy) {
              setModal('none');
            }
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-kb-border-strong bg-kb-surface p-5 text-kb-fg shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id={titleId} className="text-base font-bold text-kb-fg">
                  {modal === 'start'
                    ? 'Start Demo Match'
                    : modal === 'panel'
                      ? 'Demo Session Active'
                      : modal === 'confirm-stop'
                        ? 'Stop the current demo session?'
                        : modal === 'confirm-restart'
                          ? 'Restart demo session?'
                          : 'Demo Session History'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => !isBusy && setModal('none')}
                disabled={isBusy}
                aria-label="Close dialog"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-kb-border text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-kb-primary/50 bg-kb-live-bg px-3 py-2 text-xs text-kb-live-ink"
              >
                {errorMsg}
              </div>
            ) : null}

            {modal === 'start' ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-kb-fg-secondary">
                  Start a simulated live cricket match to demonstrate all Krikbuzz Live features.
                </p>

                {latest?.status === 'failed' && latest.failureReason ? (
                  <div className="rounded-lg border border-kb-border bg-kb-elevated p-3 text-xs text-kb-fg-secondary">
                    <span className="font-semibold text-kb-fg">Previous session failed:</span>{' '}
                    {latest.failureReason}
                  </div>
                ) : null}

                <dl className="grid grid-cols-2 gap-2 rounded-lg border border-kb-border bg-kb-elevated p-3 text-xs">
                  <div>
                    <dt className="text-kb-fg-muted">Match target</dt>
                    <dd className="mt-0.5 font-semibold text-kb-fg">Demo T20 (isolated)</dd>
                  </div>
                  <div>
                    <dt className="text-kb-fg-muted">Tick interval</dt>
                    <dd className="mt-0.5 font-semibold tabular-nums text-kb-fg">3 seconds / ball</dd>
                  </div>
                  <div>
                    <dt className="text-kb-fg-muted">Previous data</dt>
                    <dd className="mt-0.5 font-semibold text-kb-fg">Preserved in history</dd>
                  </div>
                  <div>
                    <dt className="text-kb-fg-muted">Real matches</dt>
                    <dd className="mt-0.5 font-semibold text-kb-fg">Never modified</dd>
                  </div>
                </dl>

                {!status.demoMatchAvailable ? (
                  <p className="text-xs text-kb-fg-secondary">
                    No eligible simulated demo match is currently configured in this database.
                  </p>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={openHistory}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-kb-border px-3 text-xs font-semibold text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    History
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setModal('none')}
                      disabled={isBusy}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-kb-border-strong bg-kb-surface px-3 text-xs font-semibold text-kb-fg hover:bg-kb-elevated"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStart()}
                      disabled={isBusy || !status.demoMatchAvailable}
                      data-testid="demo-start-confirm"
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 text-xs font-semibold text-kb-on-primary hover:bg-kb-primary-hover disabled:opacity-60"
                    >
                      {pendingAction === 'starting' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {pendingAction === 'starting' ? 'Starting Demo...' : 'Start Demo'}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {modal === 'panel' && active ? (
              <div className="mt-3 space-y-4">
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-kb-fg">
                      {active.matchName}
                    </span>
                    <span className="shrink-0 rounded-full border border-kb-primary/60 bg-kb-live-bg px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-kb-live-ink">
                      {formatStatusLabel(active.status)}
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-y-2 text-xs">
                    <div>
                      <dt className="text-kb-fg-muted">Session</dt>
                      <dd className="font-semibold tabular-nums text-kb-fg">{active.shortRef}</dd>
                    </div>
                    <div>
                      <dt className="text-kb-fg-muted">Started</dt>
                      <dd className="font-semibold tabular-nums text-kb-fg">
                        {formatTime(active.startedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-kb-fg-muted">Innings</dt>
                      <dd className="font-semibold tabular-nums text-kb-fg">
                        {active.inningsNumber ? `Innings ${active.inningsNumber}` : 'Ready'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-kb-fg-muted">Score</dt>
                      <dd className="font-semibold tabular-nums text-kb-fg">
                        {active.score
                          ? `${active.score.runs}/${active.score.wickets} (${active.score.overs})`
                          : '0/0 (0.0)'}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Link
                    href={`/matches/${encodeURIComponent(active.matchId)}`}
                    onClick={() => setModal('none')}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-kb-primary px-3 text-xs font-semibold text-kb-on-primary hover:bg-kb-primary-hover"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    View Demo
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setModal('confirm-stop');
                    }}
                    disabled={isBusy}
                    data-testid="demo-stop-button"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-kb-border-strong bg-kb-surface px-3 text-xs font-semibold text-kb-fg hover:bg-kb-elevated disabled:opacity-60"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    Stop Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setModal('confirm-restart');
                    }}
                    disabled={isBusy}
                    data-testid="demo-restart-button"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-kb-info/60 bg-kb-surface px-3 text-xs font-semibold text-kb-info hover:bg-kb-elevated disabled:opacity-60"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Restart Demo
                  </button>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={openHistory}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-kb-fg-secondary hover:text-kb-fg"
                  >
                    <History className="h-3.5 w-3.5" aria-hidden="true" />
                    View session history
                  </button>
                </div>
              </div>
            ) : null}

            {modal === 'confirm-stop' ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-kb-fg-secondary">
                  New simulated deliveries will stop. Existing demo data and history will be
                  preserved.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModal('panel')}
                    disabled={isBusy}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-kb-border-strong px-3 text-xs font-semibold text-kb-fg hover:bg-kb-elevated"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStop()}
                    disabled={isBusy}
                    data-testid="demo-stop-confirm"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 text-xs font-semibold text-kb-on-primary hover:bg-kb-primary-hover disabled:opacity-60"
                  >
                    {pendingAction === 'stopping' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {pendingAction === 'stopping' ? 'Stopping Demo...' : 'Stop Demo'}
                  </button>
                </div>
              </div>
            ) : null}

            {modal === 'confirm-restart' ? (
              <div className="mt-3 space-y-4">
                <p className="text-sm text-kb-fg-secondary">
                  Restarting creates a fresh demo session. The previous session will remain
                  available in history.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModal('panel')}
                    disabled={isBusy}
                    className="inline-flex min-h-[40px] items-center rounded-lg border border-kb-border-strong px-3 text-xs font-semibold text-kb-fg hover:bg-kb-elevated"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRestart()}
                    disabled={isBusy}
                    data-testid="demo-restart-confirm"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 text-xs font-semibold text-kb-on-primary hover:bg-kb-primary-hover disabled:opacity-60"
                  >
                    {pendingAction === 'restarting' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {pendingAction === 'restarting' ? 'Restarting...' : 'Restart Demo'}
                  </button>
                </div>
              </div>
            ) : null}

            {modal === 'history' ? (
              <div className="mt-3 space-y-3">
                {historyLoading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-kb-fg-secondary">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Loading history...
                  </div>
                ) : history.length === 0 ? (
                  <p className="py-6 text-center text-xs text-kb-fg-secondary">
                    No demo sessions have been started yet.
                  </p>
                ) : (
                  <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                    {history.map(item => (
                      <li
                        key={item.id}
                        className="rounded-lg border border-kb-border bg-kb-elevated p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold tabular-nums text-kb-fg">
                            {item.shortRef} · {item.matchId}
                          </span>
                          <span className="rounded-full border border-kb-border-strong px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-kb-fg-secondary">
                            {formatStatusLabel(item.status)}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-kb-fg-muted">
                          <span className="tabular-nums">
                            {formatTime(item.startedAt)} → {formatTime(item.stoppedAt ?? item.completedAt)}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums text-kb-fg-secondary">
                              {item.score
                                ? `${item.score.runs}/${item.score.wickets} (${item.score.overs})`
                                : 'No score yet'}
                            </span>
                            <Link
                              href={`/matches/${encodeURIComponent(item.matchId)}`}
                              onClick={() => setModal('none')}
                              className="inline-flex items-center gap-1 font-semibold text-kb-info hover:underline"
                            >
                              View
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setModal(active ? 'panel' : 'start')}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-kb-border-strong px-3 text-xs font-semibold text-kb-fg hover:bg-kb-elevated"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setModal('none')}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-kb-border px-3 text-xs font-semibold text-kb-fg-secondary hover:bg-kb-elevated"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
