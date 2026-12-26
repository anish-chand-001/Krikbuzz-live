'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BarChart3, Clock, RefreshCw, Sparkles, TrendingUp, Users } from 'lucide-react';
import { Button, EmptyState, ErrorState } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';

type AnalysisType =
  | 'live_analysis'
  | 'team_comparison'
  | 'momentum'
  | 'match_summary'
  | 'innings_summary'
  | 'post_match'
  | 'player_comparison';

interface InsightCard {
  title: string;
  category: string;
  explanation: string;
  supportingStats: Record<string, string | number | boolean | null>;
  entities: string[];
  importance: 'low' | 'normal' | 'high';
  basis: 'fact' | 'interpretation';
}

interface AnalysisRecord {
  id?: string;
  analysisType?: AnalysisType;
  snapshotSequence: number;
  title: string;
  summary: string;
  insights: InsightCard[];
  importance: 'low' | 'normal' | 'high';
  provider?: string;
  model?: string;
  source: string;
  cached?: boolean;
  createdAt?: string;
}

interface MatchPlayerOption {
  id: string;
  name: string;
  role: string;
}

const MODE_OPTIONS: Array<{ id: AnalysisType; label: string }> = [
  { id: 'live_analysis', label: 'Live Analysis' },
  { id: 'momentum', label: 'Momentum' },
  { id: 'team_comparison', label: 'Teams' },
  { id: 'player_comparison', label: 'Players' },
  { id: 'match_summary', label: 'Summary' },
];

export function AiAnalystPanel({
  matchId,
  isAuthenticated,
  liveSeq,
  realtimeRevision = 0,
}: {
  matchId: string;
  isAuthenticated: boolean;
  liveSeq: number;
  realtimeRevision?: number;
}) {
  const [selectedType, setSelectedType] = useState<AnalysisType>('live_analysis');
  const [selectedInnings, setSelectedInnings] = useState<number | undefined>(undefined);
  const [active, setActive] = useState<AnalysisRecord | null>(null);
  const [history, setHistory] = useState<AnalysisRecord[]>([]);
  const [players, setPlayers] = useState<MatchPlayerOption[]>([]);
  const [inningsOverview, setInningsOverview] = useState<
    Array<{
      inningsNumber: number;
      battingTeam: string;
      battingTeamShortName: string;
      totalRuns: number;
      totalWickets: number;
      overs: string;
      runRate: number | null;
      phase: string;
    }>
  >([]);
  const [battingHighlights, setBattingHighlights] = useState<
    Array<{ playerId: string; name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number | null }>
  >([]);
  const [bowlingHighlights, setBowlingHighlights] = useState<
    Array<{ playerId: string; name: string; overs: string; runsConceded: number; wickets: number; economy: number | null; dotBallPct: number | null }>
  >([]);
  const [latestIsOutdated, setLatestIsOutdated] = useState(false);
  const [playerA, setPlayerA] = useState('');
  const [playerB, setPlayerB] = useState('');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnalysis = useCallback(
    async (type: AnalysisType, inningsNum?: number) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ type, limit: '10' });
        if (inningsNum) params.set('innings', String(inningsNum));
        const res = await fetch(
          `/api/matches/${encodeURIComponent(matchId)}/analysis?${params.toString()}`,
          { cache: 'no-store' }
        );
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          throw new Error(body?.error?.message || `Unable to load analysis (${res.status}).`);
        }
        const data = await res.json();
        setActive((data.latest ?? data.preview ?? null) as AnalysisRecord | null);
        setHistory(Array.isArray(data.history) ? (data.history as AnalysisRecord[]) : []);
        setLatestIsOutdated(Boolean(data.latestIsOutdated));
        setInningsOverview(Array.isArray(data.inningsOverview) ? data.inningsOverview : []);
        setBattingHighlights(Array.isArray(data.battingHighlights) ? data.battingHighlights : []);
        setBowlingHighlights(Array.isArray(data.bowlingHighlights) ? data.bowlingHighlights : []);
        const opts = Array.isArray(data.players) ? (data.players as MatchPlayerOption[]) : [];
        setPlayers(opts);
        if (opts.length >= 2) {
          setPlayerA(prev => prev || opts[0].id);
          setPlayerB(prev => prev || opts[1].id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load cricket analysis.');
      } finally {
        setLoading(false);
      }
    },
    [matchId]
  );

  useEffect(() => {
    void loadAnalysis(selectedType, selectedInnings);
  }, [loadAnalysis, selectedType, selectedInnings, realtimeRevision]);

  const handleGenerate = async () => {
    if (!isAuthenticated) return;
    setGenerating(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        type: selectedType,
        trigger: 'on_demand',
      };
      if (selectedType === 'player_comparison' && playerA && playerB && playerA !== playerB) {
        payload.playerIds = [playerA, playerB];
      }
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || `Analysis request failed (${res.status}).`);
      }
      setActive(body as AnalysisRecord);
      setHistory(prev => {
        const next = [body as AnalysisRecord, ...prev.filter(item => item.id !== body.id)];
        return next.slice(0, 10);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate match analysis.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <section
      aria-labelledby="ai-analyst-heading"
      className="space-y-4 rounded-2xl border border-kb-border bg-kb-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 border-b border-kb-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 shrink-0 text-kb-primary" aria-hidden="true" />
            <h2 id="ai-analyst-heading" className="text-2xl font-bold tracking-tight text-kb-fg">
              AI Cricket Analyst
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-kb-fg-muted">
            Structured match, momentum, and tactical insights grounded in authoritative ball-by-ball stats · live seq #{liveSeq}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAuthenticated ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void handleGenerate()}
              disabled={generating || loading}
            >
              <Sparkles className={cn('h-4 w-4', generating && 'animate-pulse')} aria-hidden="true" />
              {generating ? 'Analyzing…' : 'Generate Analysis'}
            </Button>
          ) : (
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-kb-border-strong bg-kb-elevated px-3 py-1.5 text-xs font-semibold text-kb-fg hover:border-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
            >
              Sign in to generate AI insights
            </Link>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadAnalysis(selectedType)}
            disabled={loading}
            aria-label="Refresh analysis"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Analysis mode switcher */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Analysis modes">
        {MODE_OPTIONS.map(mode => (
          <button
            key={mode.id}
            type="button"
            onClick={() => setSelectedType(mode.id)}
            aria-pressed={selectedType === mode.id}
            className={cn(
              'min-h-[44px] cursor-pointer rounded-full px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring',
              selectedType === mode.id
                ? 'bg-kb-primary text-kb-on-primary'
                : 'border border-kb-border bg-kb-elevated text-kb-fg-secondary hover:text-kb-fg'
            )}
          >
            {mode.label}
          </button>
        ))}
      </div>

      {/* Player comparison selectors */}
      {selectedType === 'player_comparison' && players.length >= 2 ? (
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-kb-border bg-kb-elevated p-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-kb-fg-muted">
            Player A
            <select
              value={playerA}
              onChange={e => setPlayerA(e.target.value)}
              className="mt-1 block w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            >
              {players.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-kb-fg-muted">
            Player B
            <select
              value={playerB}
              onChange={e => setPlayerB(e.target.value)}
              className="mt-1 block w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            >
              {players.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {error ? (
        <ErrorState
          title="Analysis unavailable"
          message={error}
          onRetry={() => void loadAnalysis(selectedType)}
        />
      ) : loading ? (
        <div className="space-y-3" aria-busy="true">
          <div className="h-20 animate-pulse rounded-xl bg-kb-elevated" />
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="h-24 animate-pulse rounded-xl bg-kb-elevated" />
            <div className="h-24 animate-pulse rounded-xl bg-kb-elevated" />
          </div>
        </div>
      ) : !active ? (
        <EmptyState
          icon={<TrendingUp className="h-6 w-6" aria-hidden="true" />}
          title="No analysis available yet"
          description="Analysis updates from verified deliveries as play progresses."
        />
      ) : (
        <div className="space-y-4">
          <article className="rounded-xl border border-kb-border-accent bg-kb-elevated/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xl font-bold tracking-tight text-kb-fg sm:text-2xl">{active.title}</h3>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 uppercase tracking-wide',
                    active.importance === 'high'
                      ? 'bg-kb-danger-bg text-kb-danger'
                      : 'bg-kb-info-bg text-kb-info'
                  )}
                >
                  {active.importance}
                </span>
                <span className="rounded-full border border-kb-border bg-kb-surface px-2 py-0.5 text-kb-fg-muted">
                  {active.source === 'ai_grounded'
                    ? 'AI Grounded'
                    : active.source === 'deterministic_preview'
                      ? 'Live Snapshot'
                      : 'Verified Stats'}
                </span>
              </div>
            </div>
            <p className="mt-2 text-sm leading-6 text-kb-fg-secondary">{active.summary}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-kb-fg-muted">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Snapshot seq #{active.snapshotSequence}
              </span>
              {latestIsOutdated ? (
                <span className="rounded bg-kb-warning-bg px-1.5 py-0.5 font-semibold text-kb-warning">
                  Older snapshot · live #{liveSeq}
                </span>
              ) : null}
              {active.createdAt ? (
                <time dateTime={active.createdAt}>
                  Updated {new Date(active.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </time>
              ) : null}
              {active.cached ? <span>Cached for current match state</span> : null}
            </div>
          </article>

          {inningsOverview.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {inningsOverview.map(inn => (
                <button
                  key={inn.inningsNumber}
                  type="button"
                  onClick={() => setSelectedInnings(selectedInnings === inn.inningsNumber ? undefined : inn.inningsNumber)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                    selectedInnings === inn.inningsNumber
                      ? 'border-kb-primary bg-kb-live-bg'
                      : 'border-kb-border bg-kb-elevated/40 hover:border-kb-border-strong'
                  )}
                >
                  <div>
                    <p className="font-semibold text-kb-fg">
                      Innings {inn.inningsNumber} · {inn.battingTeamShortName}
                    </p>
                    <p className="text-[11px] text-kb-fg-muted">
                      {inn.phase} phase · CRR {inn.runRate !== null ? inn.runRate.toFixed(2) : '—'}
                    </p>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-kb-fg">
                    {inn.totalRuns}/{inn.totalWickets}{' '}
                    <span className="text-[11px] font-normal text-kb-fg-muted">({inn.overs})</span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {battingHighlights.length > 0 || bowlingHighlights.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {battingHighlights.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-kb-border bg-kb-elevated/30">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">Batting analysis highlights</caption>
                    <thead className="bg-kb-elevated text-[10px] uppercase tracking-wide text-kb-fg-muted">
                      <tr>
                        <th scope="col" className="px-2.5 py-2 font-semibold">Batter</th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">R(B)</th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">4s/6s</th>
                        <th scope="col" className="px-2.5 py-2 text-right font-semibold">SR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {battingHighlights.slice(0, 4).map(b => (
                        <tr key={b.playerId} className="border-t border-kb-border/60">
                          <td className="px-2.5 py-1.5 font-medium text-kb-fg">{b.name}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-kb-fg">{b.runs}({b.balls})</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-kb-fg-secondary">{b.fours}/{b.sixes}</td>
                          <td className="px-2.5 py-1.5 text-right tabular-nums text-kb-fg-secondary">{b.strikeRate !== null ? b.strikeRate.toFixed(1) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {bowlingHighlights.length > 0 ? (
                <div className="overflow-x-auto rounded-lg border border-kb-border bg-kb-elevated/30">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">Bowling analysis highlights</caption>
                    <thead className="bg-kb-elevated text-[10px] uppercase tracking-wide text-kb-fg-muted">
                      <tr>
                        <th scope="col" className="px-2.5 py-2 font-semibold">Bowler</th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">W/R</th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">Ov</th>
                        <th scope="col" className="px-2.5 py-2 text-right font-semibold">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bowlingHighlights.slice(0, 4).map(bw => (
                        <tr key={bw.playerId} className="border-t border-kb-border/60">
                          <td className="px-2.5 py-1.5 font-medium text-kb-fg">{bw.name}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-kb-fg">{bw.wickets}/{bw.runsConceded}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-kb-fg-secondary">{bw.overs}</td>
                          <td className="px-2.5 py-1.5 text-right tabular-nums text-kb-fg-secondary">{bw.economy !== null ? bw.economy.toFixed(2) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {active.insights.map((insight, idx) => (
              <article
                key={`${insight.title}-${idx}`}
                className="flex flex-col justify-between rounded-xl border border-kb-border bg-kb-elevated/40 p-3.5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-bold text-kb-fg">{insight.title}</h4>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                        insight.basis === 'fact'
                          ? 'bg-kb-success-bg text-kb-success'
                          : 'bg-kb-warning-bg text-kb-warning'
                      )}
                    >
                      {insight.basis === 'fact' ? 'Observed fact' : 'Interpretation'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-kb-fg-secondary">{insight.explanation}</p>
                </div>
                {Object.keys(insight.supportingStats ?? {}).length > 0 ? (
                  <dl className="mt-3 flex flex-wrap gap-1.5 border-t border-kb-border/60 pt-2">
                    {Object.entries(insight.supportingStats)
                      .filter(([, v]) => v !== null && v !== undefined && v !== '')
                      .slice(0, 5)
                      .map(([k, v]) => (
                        <div
                          key={k}
                          className="rounded border border-kb-border bg-kb-surface px-2 py-0.5 text-[10px]"
                        >
                          <dt className="inline text-kb-fg-muted">{k}: </dt>
                          <dd className="inline font-semibold tabular-nums text-kb-fg">{String(v)}</dd>
                        </div>
                      ))}
                  </dl>
                ) : null}
              </article>
            ))}
          </div>

          {history.length > 1 ? (
            <details className="border-t border-kb-border pt-3">
              <summary className="flex w-fit cursor-pointer items-center gap-1.5 text-xs font-semibold text-kb-fg-muted hover:text-kb-primary">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                Saved analysis history ({history.length})
              </summary>
              <ul className="mt-2.5 space-y-2">
                {history.slice(1).map(item => (
                  <li
                    key={item.id ?? `${item.snapshotSequence}-${item.title}`}
                    className="rounded-lg border border-kb-border bg-kb-elevated/40 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-kb-fg">{item.title}</span>
                      <span className="tabular-nums text-kb-fg-muted">
                        Seq #{item.snapshotSequence}
                        {item.createdAt
                          ? ` · ${new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : ''}
                      </span>
                    </div>
                    <p className="mt-0.5 text-kb-fg-secondary">{item.summary}</p>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </section>
  );
}
