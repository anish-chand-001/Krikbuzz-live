'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Button, ErrorState } from '@/components/ui/States';
import { Alert } from '@/components/ui/Alert';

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
      <div className="mx-auto max-w-[1280px] px-4 py-12 text-sm text-kb-fg-muted" role="status">
        Checking admin access…
      </div>
    );
  }

  if (authState === 'denied') {
    return (
      <div className="mx-auto max-w-[640px] px-4 py-12 sm:py-16">
        <ErrorState
          title="Administrator access required"
          message="Sign in with an administrator account to send live test requests to Gnani Evon."
          homeLink
        />
        <div className="mt-4 text-center">
          <Link
            href="/login"
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-kb-primary px-4 text-sm font-semibold text-kb-on-primary shadow-sm transition-colors hover:bg-kb-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden="true" /> Sign in
          </Link>
        </div>
      </div>
    );
  }

  const diag = current?.diagnostics ?? null;

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 px-3 py-4 sm:space-y-7 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link
            href="/admin"
            className="mb-1 inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-sm font-medium text-kb-fg-muted transition-colors hover:text-kb-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Admin Console
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold leading-tight tracking-tight text-kb-fg min-[375px]:text-3xl sm:text-4xl">
            <Sparkles className="h-6 w-6 text-kb-primary" aria-hidden="true" />
            Gnani AI Lab
          </h1>
          <p className="mt-0.5 text-sm leading-6 text-kb-fg-muted">
            Send real server-proxied test requests to Gnani Evon via{' '}
            <code className="rounded bg-kb-elevated px-1.5 py-0.5 font-mono text-xs text-kb-fg-secondary">
              POST /api/ai/test
            </code>
            . Credentials remain strictly server-side.
          </p>
        </div>
      </div>

      {/* Prompt composer */}
      <section className="kb-card p-4 sm:p-6">
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="ai-lab-prompt" className="text-sm font-semibold text-kb-fg">
              Test Prompt
            </label>
            <span className="text-xs tabular-nums text-kb-fg-muted">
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
            className="kb-input min-h-[120px] resize-y leading-6"
          />

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="submit"
              size="md"
              loading={sending}
              loadingText="Sending to Gnani…"
              disabled={!prompt.trim()}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Send Test Request
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={!current && !sending}
              onClick={handleClear}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Clear Result
            </Button>
          </div>
        </form>
      </section>

      {/* Active result */}
      {current ? (
        <section className="kb-card space-y-4 p-4 sm:p-6">
          <div
            role="status"
            className={
              current.ok
                ? 'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kb-success-border bg-kb-success-bg px-3.5 py-2.5 text-sm text-kb-success'
                : 'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kb-danger-border bg-kb-danger-bg px-3.5 py-2.5 text-sm text-kb-danger'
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
            <span className="text-xs tabular-nums opacity-80">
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
            <Alert variant="danger">{current.errorMessage}</Alert>
          )}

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
                    <span className="text-xs font-normal text-kb-fg-muted">
                      (fallback: {diag.fallbackConfigured ? 'configured' : 'not configured'})
                    </span>
                  </dd>
                </div>
                <div className="rounded-lg border border-kb-border bg-kb-elevated p-3">
                  <dt className="text-xs text-kb-fg-muted">Latency / Attempts</dt>
                  <dd className="mt-1 text-sm font-semibold tabular-nums text-kb-fg">
                    {diag.latencyMs} ms{' '}
                    <span className="text-xs font-normal text-kb-fg-muted">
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

      {/* Session history */}
      {history.length > 1 ? (
        <section className="kb-card p-4 sm:p-6">
          <h2 className="mb-3 kb-section-title">Session Test History ({history.length})</h2>
          <ul className="space-y-2">
            {history.map(item => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kb-border bg-kb-elevated px-3 py-2 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setCurrent(item)}
                  className="min-w-0 flex-1 cursor-pointer truncate rounded text-left font-medium text-kb-fg hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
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
