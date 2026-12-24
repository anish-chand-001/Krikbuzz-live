'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Clock,
  MessageSquare,
  Radio,
  RefreshCw,
  Send,
  Target,
  Trash2,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { BallEventPayload, MatchBallsResponse } from '@/types/api';
import { FormatBadge, MatchStatusBadge } from '@/components/ui/Badge';
import { Button, EmptyState, ErrorState } from '@/components/ui/States';
import { AiCommentaryPanel, type CommentaryCardData } from '@/components/match/AiCommentaryPanel';
import { cn } from '@/lib/utils/cn';
import { useMatchStream, type ChatStreamMessage, type CommentaryStreamMessage } from '@/lib/realtime/useMatchStream';

interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
}

interface MatchDetailData {
  id: string;
  matchUuid: string;
  matchName: string;
  format: 't10' | 't20' | 'odi' | 't50' | 'test';
  source: 'simulator' | 'provider';
  status:
    | 'scheduled'
    | 'ready'
    | 'toss_completed'
    | 'live'
    | 'innings_break'
    | 'super_over_pending'
    | 'super_over_in_progress'
    | 'interrupted'
    | 'completed'
    | 'abandoned'
    | 'no_result';
  lastSeq: number;
  teams: Array<{ id: string; name: string; shortName: string }>;
  result: { resultDescription: string } | null;
  currentInnings: {
    inningsNumber: number;
    battingTeamId: string;
    bowlingTeamId: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    targetRuns: number | null;
  } | null;
}

interface ScorecardData {
  innings: Array<{
    inningsId: string;
    inningsNumber: number;
    battingTeam: { name: string; shortName: string };
    totalRuns: number;
    totalWickets: number;
    overs: string;
    runRate: number;
    extras: { wides: number; no_balls: number; byes: number; leg_byes: number; total: number };
    batters: Array<{ playerId: string; name: string; runs: number; balls: number; fours: number; sixes: number; strikeRate: number; isOut: boolean; dismissal: string | null }>;
    bowlers: Array<{ playerId: string; name: string; overs: string; maidens: number; runsConceded: number; wickets: number; economy: number }>;
  }>;
}

interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  points: number;
  correctCount: number;
  settledCount: number;
}

interface PredictionRow {
  id: string;
  innings: number;
  over: number;
  bucket: string;
  status: string;
  points: number | null;
}

function ballBadge(ball: BallEventPayload): { label: string; className: string } {
  if (ball.wicket) return { label: 'W', className: 'bg-kb-primary text-white' };
  const wides = ball.extras?.wides ?? 0;
  const noBalls = ball.extras?.no_balls ?? 0;
  if (wides > 0) {
    return {
      label: `${ball.totalRuns ?? wides}wd`,
      className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
    };
  }
  if (noBalls > 0) {
    return {
      label: `${ball.totalRuns ?? noBalls}nb`,
      className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
    };
  }
  const runs = ball.totalRuns ?? ball.runsBatter ?? 0;
  if (runs === 6) return { label: '6', className: 'bg-emerald-600 text-white' };
  if (runs === 4) return { label: '4', className: 'bg-sky-600 text-white' };
  if (runs === 0) return { label: '0', className: 'bg-kb-elevated text-kb-fg-secondary border border-kb-border' };
  return { label: String(runs), className: 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900' };
}

function describeBall(ball: BallEventPayload): string {
  const parts: string[] = [];
  if (ball.wicket) parts.push(`WICKET (${ball.wicket.dismissalType ?? 'out'})`);
  if ((ball.extras?.wides ?? 0) > 0) parts.push(`Wide +${ball.extras?.wides}`);
  if ((ball.extras?.no_balls ?? 0) > 0) parts.push(`No-ball +${ball.extras?.no_balls}`);
  if ((ball.extras?.byes ?? 0) > 0) parts.push(`Byes ${ball.extras?.byes}`);
  if ((ball.extras?.leg_byes ?? 0) > 0) parts.push(`Leg-byes ${ball.extras?.leg_byes}`);
  if ((ball.runsBatter ?? 0) > 0) {
    parts.push(`${ball.runsBatter} run${ball.runsBatter === 1 ? '' : 's'} off bat`);
  } else if (parts.length === 0) {
    parts.push('Dot ball');
  }
  if (ball.isFreeHit) parts.push('Free Hit');
  return parts.join(' · ');
}

type TabKey = 'balls' | 'scorecard' | 'predictions' | 'leaderboard' | 'chat';

export function MatchDetailClient({ matchId }: { matchId: string }) {
  const [tab, setTab] = useState<TabKey>('balls');
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [match, setMatch] = useState<MatchDetailData | null>(null);
  const [balls, setBalls] = useState<BallEventPayload[]>([]);
  const [lastSeq, setLastSeq] = useState(0);
  const [scorecard, setScorecard] = useState<ScorecardData | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatStreamMessage[]>([]);
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);
  const [commentary, setCommentary] = useState<CommentaryCardData[]>([]);
  const [commentaryAnalyzing, setCommentaryAnalyzing] = useState(false);
  const [commentaryUnavailable, setCommentaryUnavailable] = useState(false);
  const commentarySeqRef = useRef(0);
  const commentaryAnalyzingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [predInnings, setPredInnings] = useState(1);
  const [predOver, setPredOver] = useState(1);
  const [predBucket, setPredBucket] = useState<'0-5' | '6-10' | '11+'>('6-10');
  const [predMsg, setPredMsg] = useState<string | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDetailAndScorecard = useCallback(async () => {
    const [detailRes, scRes] = await Promise.all([
      fetch(`/api/matches/${encodeURIComponent(matchId)}`, { cache: 'no-store' }),
      fetch(`/api/matches/${encodeURIComponent(matchId)}/scorecard`, { cache: 'no-store' }),
    ]);
    if (detailRes.status === 404) {
      setNotFound(true);
      return false;
    }
    if (!detailRes.ok) {
      const b = await detailRes.json().catch(() => null);
      throw new Error(b?.error?.message || `Failed to load match (${detailRes.status}).`);
    }
    const detail = (await detailRes.json()) as MatchDetailData;
    setMatch(detail);
    setLastSeq(prev => Math.max(prev, Number(detail.lastSeq ?? 0)));
    if (scRes.ok) setScorecard((await scRes.json()) as ScorecardData);
    return true;
  }, [matchId]);

  const loadLeaderboard = useCallback(async () => {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      setLeaderboard(Array.isArray(d.entries) ? d.entries : []);
    }
  }, [matchId]);

  const loadChat = useCallback(async () => {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`, { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      setChatMessages(Array.isArray(d.messages) ? [...d.messages].reverse() : []);
    }
  }, [matchId]);

  const loadCommentary = useCallback(async (since?: number) => {
    const isCatchUp = since !== undefined;
    let cursor = Math.max(0, since ?? 0);
    const incoming: CommentaryCardData[] = [];
    let finalStatus: { analyzing?: boolean; temporarilyUnavailable?: boolean } = {};
    // Reconnect pages are ascending by event sequence; keep advancing until all missed items arrive.
    for (let page = 0; page < (isCatchUp ? 20 : 1); page += 1) {
      const query = isCatchUp ? `?since=${cursor}&limit=50` : '?limit=20';
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/commentary${query}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data.commentary) ? data.commentary as CommentaryCardData[] : [];
      incoming.push(...rows);
      finalStatus = data;
      if (!isCatchUp || !data.hasMore || rows.length === 0) break;
      const nextCursor = Math.max(cursor, ...rows.map(item => Number(item.eventSequence) || 0));
      if (nextCursor <= cursor) break;
      cursor = nextCursor;
    }
    setCommentary(previous => {
      const byId = new Map(previous.map(item => [item.id, item]));
      for (const item of incoming) if (item?.id) byId.set(item.id, item);
      return [...byId.values()].sort((a, b) => a.eventSequence - b.eventSequence).slice(-50);
    });
    commentarySeqRef.current = Math.max(commentarySeqRef.current,
      incoming.reduce((max, item) => Math.max(max, Number(item.eventSequence) || 0), 0));
    setCommentaryAnalyzing(Boolean(finalStatus.analyzing));
    setCommentaryUnavailable(Boolean(finalStatus.temporarilyUnavailable));
  }, [matchId]);

  const loadMyPredictions = useCallback(async () => {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (res.ok) {
      const d = await res.json();
      setMyPredictions(Array.isArray(d.predictions) ? d.predictions : []);
    }
  }, [matchId]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const ok = await loadDetailAndScorecard();
      if (!ok) return;

      const [ballsRes, meRes] = await Promise.all([
        fetch(`/api/matches/${encodeURIComponent(matchId)}/balls?since=0&limit=100`, { cache: 'no-store' }),
        fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      if (ballsRes.ok) {
        const bd = (await ballsRes.json()) as MatchBallsResponse;
        setBalls(Array.isArray(bd.balls) ? [...bd.balls].reverse() : []);
        setLastSeq(prev => Math.max(prev, Number(bd.lastSeq ?? 0)));
      }
      if (meRes.ok) {
        const md = await meRes.json();
        setUser(md.user ?? null);
        void loadMyPredictions();
      } else {
        setUser(null);
      }
      await Promise.all([loadLeaderboard(), loadChat(), loadCommentary()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load match.');
    } finally {
      setLoading(false);
    }
  }, [matchId, loadDetailAndScorecard, loadLeaderboard, loadChat, loadCommentary, loadMyPredictions]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const { connectionState } = useMatchStream({
    matchId,
    initialSeq: lastSeq,
    enabled: !loading && !notFound && !error,
    onBall: (seq, delivery) => {
      setLastSeq(prev => Math.max(prev, seq));
      setCommentaryAnalyzing(true);
      if (commentaryAnalyzingTimerRef.current) clearTimeout(commentaryAnalyzingTimerRef.current);
      commentaryAnalyzingTimerRef.current = setTimeout(() => setCommentaryAnalyzing(false), 12_000);
      setBalls(prev => {
        if (prev.some(b => b.seq === seq)) return prev;
        return [{ ...delivery, seq }, ...prev].slice(0, 120);
      });
      void loadDetailAndScorecard();
    },
    onChat: msg => {
      setChatMessages(prev => {
        if (prev.some(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    },
    onCommentary: (msg: CommentaryStreamMessage) => {
      if (!msg.id) return;
      commentarySeqRef.current = Math.max(commentarySeqRef.current, msg.eventSequence);
      setCommentary(previous => {
        if (previous.some(item => item.id === msg.id)) return previous;
        return [...previous, msg].sort((a, b) => a.eventSequence - b.eventSequence).slice(-50);
      });
      setCommentaryAnalyzing(false);
      setCommentaryUnavailable(false);
      if (commentaryAnalyzingTimerRef.current) clearTimeout(commentaryAnalyzingTimerRef.current);
    },
    onLeaderboardUpdated: () => {
      void loadLeaderboard();
      if (user) void loadMyPredictions();
    },
    onMatchStatus: () => {
      void loadDetailAndScorecard();
    },
  });

  useEffect(() => {
    if (connectionState === 'live') void loadCommentary(commentarySeqRef.current);
  }, [connectionState, loadCommentary]);

  useEffect(() => () => {
    if (commentaryAnalyzingTimerRef.current) clearTimeout(commentaryAnalyzingTimerRef.current);
  }, []);

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    setChatError(null);
    if (!chatText.trim()) return;
    setChatSending(true);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ text: chatText }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setChatError(body?.error?.message || `Failed to send (${res.status})`);
        return;
      }
      setChatText('');
      setChatMessages(prev => (prev.some(m => m.id === body.id) ? prev : [...prev, body]));
    } catch {
      setChatError('Network error sending message.');
    } finally {
      setChatSending(false);
    }
  };

  const handleDeleteChat = async (msgId: string) => {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(msgId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    if (res.ok) {
      setChatMessages(prev => prev.filter(m => m.id !== msgId));
    }
  };

  const handlePredict = async (e: FormEvent) => {
    e.preventDefault();
    setPredMsg(null);
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ innings: predInnings, over: predOver, bucket: predBucket }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setPredMsg(body?.error?.message || `Prediction failed (${res.status})`);
      return;
    }
    setPredMsg(`Prediction saved: Innings ${predInnings}, Over ${predOver} → ${predBucket} runs.`);
    void loadMyPredictions();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] px-3 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 h-40 animate-pulse rounded-2xl bg-kb-elevated" />
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-kb-elevated" />
          ))}
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-16 sm:px-6">
        <EmptyState
          title="Match not found"
          description={`No match with identifier "${matchId}" exists.`}
          action={
            <Link href="/" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 py-2 text-sm font-semibold text-white">
              <ArrowLeft className="h-4 w-4" /> Back to Match Centre
            </Link>
          }
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-16 sm:px-6">
        <ErrorState title="Unable to load match" message={error} onRetry={() => void loadAll()} homeLink />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1280px] px-3 py-6 sm:px-6 sm:py-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 sm:mb-5">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-kb-fg-muted hover:text-kb-primary">
          <ArrowLeft className="h-4 w-4" /> All matches
        </Link>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
              connectionState === 'live'
                ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200'
                : connectionState === 'reconnecting'
                  ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200'
                  : 'bg-kb-elevated text-kb-fg-muted'
            )}
          >
            {connectionState === 'live' ? (
              <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {connectionState === 'live'
              ? 'WS Live'
              : connectionState === 'reconnecting'
                ? 'Reconnecting…'
                : connectionState === 'connecting'
                  ? 'Connecting…'
                  : 'Offline'}
          </span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadAll()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </div>

      {/* Match Header / Scoreboard */}
      <section className="kb-hero mb-6 rounded-2xl border border-kb-border p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          {match ? <MatchStatusBadge status={match.status} /> : null}
          {match ? <FormatBadge format={match.format} /> : null}
          <span className="rounded border border-kb-border bg-kb-elevated px-2 py-0.5 font-mono text-xs text-kb-fg-muted">
            seq #{lastSeq}
          </span>
        </div>
        <h1 className="mt-2 font-heading text-2xl tracking-wide text-kb-fg sm:text-4xl lg:text-5xl">
          {match?.matchName ?? matchId}
        </h1>
        {match?.result ? (
          <p className="mt-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            {match.result.resultDescription}
          </p>
        ) : null}

        {match?.teams?.length ? (
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-kb-border pt-4 sm:grid-cols-2">
            {match.teams.map(team => {
              const cur = match.currentInnings;
              const isBatting = cur && cur.battingTeamId === team.id;
              return (
                <div
                  key={team.id}
                  className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-kb-border bg-kb-surface px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-kb-border bg-kb-elevated font-mono text-xs font-bold text-kb-fg">
                      {team.shortName.slice(0, 3).toUpperCase()}
                    </span>
                    <span className="truncate font-semibold text-kb-fg">{team.name}</span>
                  </div>
                  {isBatting && cur ? (
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="text-xl font-bold text-kb-fg sm:text-2xl">
                        {cur.runs}/{cur.wickets}
                      </p>
                      <p className="text-xs text-kb-fg-muted">
                        {cur.overs} ov{cur.targetRuns ? ` · Target ${cur.targetRuns}` : ''}
                      </p>
                    </div>
                  ) : (
                    <span className="shrink-0 text-xs text-kb-fg-muted">Waiting</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      <AiCommentaryPanel
        commentary={commentary}
        analyzing={commentaryAnalyzing}
        temporarilyUnavailable={commentaryUnavailable}
      />

      {/* Scrollable Tabs Row on Narrow Mobile */}
      <div
        className="mb-6 flex gap-2 overflow-x-auto border-b border-kb-border pb-3"
        role="tablist"
        aria-label="Match sections"
      >
        {(
          [
            { id: 'balls', label: 'Ball-by-Ball', icon: Radio },
            { id: 'scorecard', label: 'Scorecard', icon: Trophy },
            { id: 'predictions', label: 'Predictions', icon: Target },
            { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
            { id: 'chat', label: `Chat (${chatMessages.length})`, icon: MessageSquare },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              'inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors',
              tab === id
                ? 'bg-kb-primary text-white'
                : 'border border-kb-border bg-kb-surface text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'balls' ? (
        balls.length === 0 ? (
          <EmptyState
            icon={<Clock className="h-6 w-6" />}
            title="No deliveries recorded yet"
            description="When play or simulation starts, balls stream here live over WebSocket."
          />
        ) : (
          <ol className="space-y-2.5">
            {balls.map((ball, i) => {
              const badge = ballBadge(ball);
              return (
                <li
                  key={ball.id ?? `${ball.seq ?? i}`}
                  className="flex items-center gap-3 rounded-xl border border-kb-border bg-kb-surface px-3.5 py-3 sm:gap-4 sm:px-4"
                >
                  <span
                    className={cn(
                      'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold',
                      badge.className
                    )}
                  >
                    {badge.label}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold text-kb-fg">
                      {describeBall(ball)}
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-kb-fg-muted">
                      Over {ball.overNumber ?? '–'}.{ball.legalBallInOver ?? 0} · Seq #{ball.seq ?? '–'}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )
      ) : null}

      {tab === 'scorecard' ? (
        <div className="space-y-6">
          {(scorecard?.innings ?? []).map(inn => (
            <div key={inn.inningsId} className="overflow-hidden rounded-xl border border-kb-border bg-kb-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-3 text-white dark:bg-slate-950">
                <h2 className="font-heading text-lg tracking-wide sm:text-xl">
                  {inn.battingTeam.name} — Innings {inn.inningsNumber}
                </h2>
                <span className="font-mono text-xs font-bold tabular-nums sm:text-sm">
                  {inn.totalRuns}/{inn.totalWickets} ({inn.overs} ov · CRR {inn.runRate.toFixed(2)})
                </span>
              </div>
              <div className="overflow-x-auto p-3 sm:p-4">
                <table className="w-full min-w-[420px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-kb-border text-xs uppercase text-kb-fg-muted">
                      <th className="py-2 pr-2">Batter</th>
                      <th className="py-2 text-right">R</th>
                      <th className="py-2 text-right">B</th>
                      <th className="py-2 text-right">4s</th>
                      <th className="py-2 text-right">6s</th>
                      <th className="py-2 text-right">SR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inn.batters.map(b => (
                      <tr key={b.playerId} className="border-b border-kb-border/60">
                        <td className="py-2 pr-2 font-medium text-kb-fg">
                          {b.name}{' '}
                          {b.isOut ? (
                            <span className="text-xs text-kb-fg-muted">({b.dismissal})</span>
                          ) : (
                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">*</span>
                          )}
                        </td>
                        <td className="py-2 text-right font-bold tabular-nums text-kb-fg">{b.runs}</td>
                        <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{b.balls}</td>
                        <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{b.fours}</td>
                        <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{b.sixes}</td>
                        <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{b.strikeRate.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 text-xs text-kb-fg-muted">
                  Extras: {inn.extras.total} (wd {inn.extras.wides}, nb {inn.extras.no_balls}, b {inn.extras.byes}, lb {inn.extras.leg_byes})
                </p>
                {inn.bowlers.length > 0 ? (
                  <table className="mt-4 w-full min-w-[420px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-kb-border text-xs uppercase text-kb-fg-muted">
                        <th className="py-2 pr-2">Bowler</th>
                        <th className="py-2 text-right">O</th>
                        <th className="py-2 text-right">M</th>
                        <th className="py-2 text-right">R</th>
                        <th className="py-2 text-right">W</th>
                        <th className="py-2 text-right">Econ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inn.bowlers.map(bw => (
                        <tr key={bw.playerId} className="border-b border-kb-border/60">
                          <td className="py-2 pr-2 font-medium text-kb-fg">{bw.name}</td>
                          <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{bw.overs}</td>
                          <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{bw.maidens}</td>
                          <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{bw.runsConceded}</td>
                          <td className="py-2 text-right font-bold tabular-nums text-kb-fg">{bw.wickets}</td>
                          <td className="py-2 text-right tabular-nums text-kb-fg-secondary">{bw.economy.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === 'predictions' ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-kb-border bg-kb-surface p-5">
            <h2 className="font-heading text-2xl text-kb-fg">Over Runs Prediction</h2>
            <p className="mt-1 text-xs text-kb-fg-muted">Free-to-play: 10 pts exact, 3 pts adjacent, 0 miss.</p>
            {user ? (
              <form onSubmit={handlePredict} className="mt-4 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="pred-innings" className="text-xs font-semibold text-kb-fg-muted">Innings</label>
                    <input
                      id="pred-innings"
                      type="number"
                      min={1}
                      max={4}
                      value={predInnings}
                      onChange={e => setPredInnings(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
                    />
                  </div>
                  <div>
                    <label htmlFor="pred-over" className="text-xs font-semibold text-kb-fg-muted">Over</label>
                    <input
                      id="pred-over"
                      type="number"
                      min={1}
                      max={50}
                      value={predOver}
                      onChange={e => setPredOver(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
                    />
                  </div>
                  <div>
                    <label htmlFor="pred-bucket" className="text-xs font-semibold text-kb-fg-muted">Runs</label>
                    <select
                      id="pred-bucket"
                      value={predBucket}
                      onChange={e => setPredBucket(e.target.value as '0-5' | '6-10' | '11+')}
                      className="mt-1 w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
                    >
                      <option value="0-5">0-5</option>
                      <option value="6-10">6-10</option>
                      <option value="11+">11+</option>
                    </select>
                  </div>
                </div>
                <Button type="submit" size="sm" className="w-full sm:w-auto">
                  Submit Prediction
                </Button>
                {predMsg ? <p className="text-xs font-medium text-kb-fg-secondary">{predMsg}</p> : null}
              </form>
            ) : (
              <p className="mt-4 text-sm text-kb-fg-muted">
                <Link href="/login" className="font-semibold text-kb-primary hover:underline">Sign in</Link> to submit predictions.
              </p>
            )}
          </div>
          <div className="rounded-xl border border-kb-border bg-kb-surface p-5">
            <h2 className="font-heading text-2xl text-kb-fg">My Predictions</h2>
            {myPredictions.length === 0 ? (
              <p className="mt-3 text-sm text-kb-fg-muted">No predictions submitted yet.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {myPredictions.map(p => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-kb-elevated px-3 py-2 text-kb-fg">
                    <span>Inn {p.innings} · Over {p.over} → <strong>{p.bucket}</strong></span>
                    <span className="text-xs font-semibold text-kb-fg-muted">
                      {p.status}{p.points !== null ? ` (+${p.points} pts)` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'leaderboard' ? (
        leaderboard.length === 0 ? (
          <EmptyState title="No leaderboard entries yet" description="Settled predictions award points and populate this leaderboard." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-kb-border bg-kb-surface">
            <table className="w-full min-w-[360px] text-left text-sm">
              <thead className="bg-kb-elevated text-xs uppercase text-kb-fg-muted">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Fan</th>
                  <th className="px-4 py-3 text-right">Points</th>
                  <th className="px-4 py-3 text-right">Exact</th>
                  <th className="px-4 py-3 text-right">Settled</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map(e => (
                  <tr key={e.userId} className="border-t border-kb-border">
                    <td className="px-4 py-3 font-bold tabular-nums text-kb-fg">#{e.rank}</td>
                    <td className="px-4 py-3 font-medium text-kb-fg">{e.displayName}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-kb-primary">{e.points}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-kb-fg-secondary">{e.correctCount}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-kb-fg-secondary">{e.settledCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {tab === 'chat' ? (
        <div className="rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-5">
          <div className="mb-4 max-h-96 space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
            {chatMessages.length === 0 ? (
              <p className="py-6 text-center text-sm text-kb-fg-muted">No messages yet. Start the match conversation!</p>
            ) : (
              chatMessages.map(m => (
                <div key={m.id} className="flex items-start justify-between gap-2 rounded-lg bg-kb-elevated px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold text-kb-fg">{m.displayName}</span>
                    <span className="ml-2 text-xs text-kb-fg-muted">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <p className="mt-0.5 break-words text-kb-fg-secondary">{m.text}</p>
                  </div>
                  {user?.role === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteChat(m.id)}
                      aria-label="Remove message"
                      className="shrink-0 cursor-pointer rounded p-1.5 text-kb-fg-muted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>

          {user ? (
            <form onSubmit={handleSendChat} className="space-y-2">
              {chatError ? (
                <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
                  {chatError}
                </p>
              ) : null}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={chatText}
                  onChange={e => setChatText(e.target.value)}
                  maxLength={500}
                  aria-label="Chat message"
                  placeholder="Share your reaction…"
                  className="min-h-[42px] min-w-0 flex-1 rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
                />
                <Button
                  type="submit"
                  size="sm"
                  aria-label="Send message"
                  disabled={chatSending || !chatText.trim()}
                  className="shrink-0"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Send</span>
                </Button>
              </div>
            </form>
          ) : (
            <p className="border-t border-kb-border pt-3 text-sm text-kb-fg-muted">
              <Link href="/login" className="font-semibold text-kb-primary hover:underline">Sign in</Link> to join the live fan chat.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
