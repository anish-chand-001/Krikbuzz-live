'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Button, ErrorState } from '@/components/ui/States';

const DEFAULT_PROMPT =
  'You are an expert cricket assistant for Krikbuzz Live. Explain the difference between run rate and required run rate using a simple T20 cricket example.';

interface AiUsageDiagnostics {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
}

interface AiDiagnostics {
  provider: string;
  baseUrl: string | null;
  model: string | null;
  accountLabel: string;
  failoverEnabled: boolean;
  fallbackConfigured: boolean;
  attempts: number;
  httpStatus: number | null;
  latencyMs: number;
  usage: AiUsageDiagnostics | null;
  providerRequestId: string | null;
}

interface TestRunRecord {
  id: string;
  timestamp: string;
  prompt: string;
  ok: boolean;
  text?: string;
  errorCode?: string;
  errorMessage?: string;
  diagnostics?: AiDiagnostics | null;
}

export function AiLabClient() {
  const [authState, setAuthState] = useState<'loading' | 'admin' | 'denied'>('loading');
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT);
  const [sending, setSending] = useState(false);
  const [current, setCurrent] = useState<TestRunRecord | null>(null);
  const [history, setHistory] = useState<TestRunRecord[]>([]);

  const checkAdmin = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        setAuthState('denied');
        return;
      }
      const data = await res.json();
      setAuthState(data?.user?.role === 'admin' ? 'admin' : 'denied');
    } catch {
      setAuthState('denied');
    }
  }, []);

  useEffect(() => {
    void checkAdmin();
  }, [checkAdmin]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || sending) return;

    setSending(true);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ prompt: trimmed }),
      });

      const body = await res.json().catch(() => null);
      const record: TestRunRecord = res.ok
        ? {
            id: `${Date.now()}`,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            prompt: trimmed,
            ok: true,
            text: typeof body?.text === 'string' ? body.text : '',
            diagnostics: body?.diagnostics ?? null,
          }
        : {
            id: `${Date.now()}`,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            prompt: trimmed,
            ok: false,
            errorCode: body?.error?.code || `HTTP_${res.status}`,
            errorMessage: body?.error?.message || `Request failed with status ${res.status}.`,
            diagnostics: body?.diagnostics ?? null,
          };

      setCurrent(record);
      setHistory(prev => [record, ...prev].slice(0, 10));
    } catch {
      const record: TestRunRecord = {
        id: `${Date.now()}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        prompt: trimmed,
        ok: false,
        errorCode: 'NETWORK_ERROR',
        errorMessage: 'Unable to reach /api/ai/test. Check that the local server is running.',
        diagnostics: null,
      };
      setCurrent(record);
      setHistory(prev => [record, ...prev].slice(0, 10));
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    setCurrent(null);
  };

  if (authState === 'loading') {
    return (
      <div className="mx-auto max-w-[1280px] px-4 py-12 text-sm text-kb-fg-muted">
        Checking admin access…
      </div>
    );
  }

  if (authState === 'denied') {
    return (
      <div className="mx-auto max-w-[640px] px-4 py-16">
        <ErrorState
          title="Administrator access required"
          message="Sign in with an administrator account to send live test requests to Gnani Evon."
          homeLink
        />
        <div className="mt-4 text-center">
          <Link
            href="/login"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 py-2 text-sm font-semibold text-white hover:bg-kb-primary-hover"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" /> Sign in
          </Link>
        </div>
      </div>
    );
  }

  const diag = current?.diagnostics ?? null;

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-3 py-6 sm:space-y-8 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/admin"
            className="mb-2 inline-flex items-center gap-1.5 text-sm font-medium text-kb-fg-muted hover:text-kb-fg"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Admin Console
          </Link>
          <h1 className="flex items-center gap-2 font-heading text-3xl tracking-wide text-kb-fg sm:text-4xl">
            <Sparkles className="h-6 w-6 text-kb-primary" aria-hidden="true" />
            Gnani AI Lab
          </h1>
          <p className="text-sm text-kb-fg-muted">
            Send real server-proxied test requests to Gnani Evon via{' '}
            <code className="rounded bg-kb-elevated px-1.5 py-0.5 text-xs text-kb-fg">
              POST /api/ai/test
            </code>
            . Credentials remain strictly server-side.
          </p>
        </div>
      </div>

      {/* Prompt Composer */}
      <section className="rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-6">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="ai-lab-prompt" className="text-sm font-semibold text-kb-fg">
              Test Prompt
            </label>
            <span className="text-xs text-kb-fg-muted tabular-nums">
              {prompt.trim().length} / 2000 chars
            </span>
          </div>

          <textarea
            id="ai-lab-prompt"
            rows={4}
            maxLength={2000}
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder="Enter a cricket prompt to send to Gnani Evon…"
            className="w-full rounded-lg border-kb-border-strong bg-kb-input p-3 text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={sending || !prompt.trim()}>
              {sending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Sending to Gnani…
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send Test Request
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={!current && !sending}
              onClick={handleClear}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Clear Result
            </Button>
          </div>
        </form>
      </section>

      {/* Active Result */}
      {current ? (
        <section className="space-y-4 rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-6">
          <div
            role="status"
            className={
              current.ok
                ? 'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                : 'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200'
            }
          >
            <span className="inline-flex items-center gap-2 font-semibold">
              {current.ok ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Provider Response Received
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Request Failed ({current.errorCode})
                </>
              )}
            </span>
            <span className="text-xs opacity-80 tabular-nums">
              {diag?.httpStatus ? `HTTP ${diag.httpStatus} · ` : ''}
              {current.timestamp}
            </span>
          </div>

          {current.ok ? (
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-kb-fg-muted">
                Generated Response
              </h2>
              <div
                data-testid="ai-lab-response"
                className="whitespace-pre-wrap rounded-lg border border-kb-border bg-kb-elevated p-4 text-sm leading-relaxed text-kb-fg"
              >
                {current.text}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-kb-border bg-kb-elevated p-4 text-sm text-kb-fg-secondary">
              {current.errorMessage}
            </div>
          )}

          {/* Diagnostics Grid */}
          {diag ? (
            <div className="space-y-2 pt-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-kb-fg-muted">
                Safe Request Diagnostics
              </h2>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3">
                  <dt className="text-xs text-kb-fg-muted">Provider / Model</dt>
                  <dd className="mt-1 break-words text-sm font-semibold text-kb-fg">
                    {diag.provider} · {diag.model ?? 'unknown'}
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3">
                  <dt className="text-xs text-kb-fg-muted">Account Used</dt>
                  <dd className="mt-1 text-sm font-semibold text-kb-fg">
                    {diag.accountLabel}{' '}
                    <span className="font-normal text-xs text-kb-fg-muted">
                      (fallback: {diag.fallbackConfigured ? 'configured' : 'not configured'})
                    </span>
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3">
                  <dt className="text-xs text-kb-fg-muted">Latency / Attempts</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-kb-fg">
                    {diag.latencyMs} ms{' '}
                    <span className="font-normal text-xs text-kb-fg-muted">
                      ({diag.attempts} {diag.attempts === 1 ? 'attempt' : 'attempts'})
                    </span>
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3">
                  <dt className="text-xs text-kb-fg-muted">Token Usage</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-kb-fg">
                    {diag.usage
                      ? `${diag.usage.promptTokens ?? '—'} in / ${diag.usage.completionTokens ?? '—'} out (${diag.usage.totalTokens ?? '—'} total)`
                      : 'Not reported'}
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3 sm:col-span-2">
                  <dt className="text-xs text-kb-fg-muted">Endpoint</dt>
                  <dd className="mt-1 break-all font-mono text-xs text-kb-fg-secondary">
                    {diag.baseUrl ? `${diag.baseUrl}/chat/completions` : '—'}
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3 sm:col-span-2">
                  <dt className="text-xs text-kb-fg-muted">Provider Request ID</dt>
                  <dd className="mt-1 break-all font-mono text-xs text-kb-fg-secondary">
                    {diag.providerRequestId ?? 'Not reported'}
                  </dd>
                </div>
              </dl>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Session History */}
      {history.length > 1 ? (
        <section className="rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-6">
          <h2 className="mb-3 font-heading text-xl tracking-wide text-kb-fg">
            Session Test History ({history.length})
          </h2>
          <ul className="space-y-2">
            {history.map(item => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kb-border bg-kb-elevated px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setCurrent(item)}
                  className="min-w-0 flex-1 truncate text-left font-medium text-kb-fg hover:text-kb-primary"
                >
                  {item.ok ? 'PASS' : `FAIL (${item.errorCode})`} · {item.prompt}
                </button>
                <span className="shrink-0 tabular-nums text-kb-fg-muted">
                  {item.diagnostics ? `${item.diagnostics.latencyMs} ms · ` : ''}
                  {item.timestamp}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
