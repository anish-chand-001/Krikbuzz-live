'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  BarChart3,
  ClipboardList,
  Clock,
  ChevronDown,
  MessageSquare,
  Mic,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { BallEventPayload, MatchBallsResponse } from '@/types/api';
import { MatchStatusBadge } from '@/components/ui/Badge';
import { Button, EmptyState, ErrorState } from '@/components/ui/States';
import { Alert } from '@/components/ui/Alert';
import { AiCommentaryPanel, type CommentaryCardData } from '@/components/match/AiCommentaryPanel';
import { cn } from '@/lib/utils/cn';
import { useSession } from '@/components/auth/SessionProvider';
import { AiAnalystPanel } from '@/components/match/ai/analyst/AiAnalystPanel';
import { AskMatchPanel } from '@/components/match/ai/ask-the-match/AskMatchPanel';
import { VoiceAssistantPanel } from '@/components/match/ai/voice/VoiceAssistantPanel';
import {
  useMatchStream,
  type ChatStreamMessage,
  type CommentaryStreamMessage,
} from '@/lib/realtime/useMatchStream';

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
    batters: Array<{
      playerId: string;
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      strikeRate: number;
      isOut: boolean;
      dismissal: string | null;
    }>;
    bowlers: Array<{
      playerId: string;
      name: string;
      overs: string;
      maidens: number;
      runsConceded: number;
      wickets: number;
      economy: number;
    }>;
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

const FORMAT_MAX_OVERS: Partial<Record<MatchDetailData['format'], number>> = {
  t10: 10,
  t20: 20,
  odi: 50,
  t50: 50,
};

function ballBadge(ball: BallEventPayload): { label: string; className: string } {
  if (ball.wicket) return { label: 'W', className: 'bg-kb-primary text-kb-on-primary' };
  const wides = ball.extras?.wides ?? 0;
  const noBalls = ball.extras?.no_balls ?? 0;
  if (wides > 0) {
    return {
      label: `${ball.totalRuns ?? wides}wd`,
      className: 'border border-kb-warning-border bg-kb-warning-bg text-kb-warning',
    };
  }
  if (noBalls > 0) {
    return {
      label: `${ball.totalRuns ?? noBalls}nb`,
      className: 'border border-kb-warning-border bg-kb-warning-bg text-kb-warning',
    };
  }
  const runs = ball.totalRuns ?? ball.runsBatter ?? 0;
  if (runs === 6) return { label: '6', className: 'bg-emerald-700 text-white' };
  if (runs === 4) return { label: '4', className: 'bg-sky-700 text-white' };
  if (runs === 0) {
    return { label: '0', className: 'border border-kb-border bg-kb-elevated text-kb-fg-muted' };
  }
  return { label: String(runs), className: 'border border-kb-border bg-kb-elevated text-kb-fg' };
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

function BallRow({ ball }: { ball: BallEventPayload }) {
  const badge = ballBadge(ball);
  return (
    <li className="flex items-center gap-3 rounded-full border border-kb-border bg-kb-surface px-3 py-2.5 sm:gap-4 sm:px-4">
      <span
        className={cn(
          'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold tabular-nums',
          badge.className
        )}
      >
        {badge.label}
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-semibold text-kb-fg">{describeBall(ball)}</p>
        <p className="mt-0.5 text-xs tabular-nums text-kb-fg-muted">
          Over {ball.overNumber ?? '–'}.{ball.legalBallInOver ?? 0} · Seq #{ball.seq ?? '–'}
        </p>
      </div>
    </li>
  );
}

function formatRate(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '—';
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

type TabKey = 'balls' | 'scorecard' | 'predictions' | 'leaderboard' | 'chat' | 'analysis' | 'ask' | 'voice';

const TAB_DEFS = [
  { id: 'balls', label: 'Live', icon: Radio },
  { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
  { id: 'predictions', label: 'Predictions', icon: Target },
  { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'analysis', label: 'AI Analyst', icon: BarChart3 },
  { id: 'ask', label: 'Ask Match', icon: Sparkles },
  { id: 'voice', label: 'Voice', icon: Mic },
] as const;

const MATCH_TAB_IDS: TabKey[] = ['balls', 'scorecard', 'analysis', 'ask', 'voice'];
const COMMUNITY_TAB_IDS: TabKey[] = ['predictions', 'leaderboard', 'chat'];

const CTA_LINK_CLASS =
  'inline-flex min-h-[44px] cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-lg bg-kb-primary px-4 text-sm font-semibold text-kb-on-primary shadow-sm transition-[background-color,transform] duration-150 hover:bg-kb-primary-hover active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

export function MatchDetailClient({
  matchId,
  view = 'match',
}: {
  matchId: string;
  view?: 'match' | 'community';
}) {
  const { user } = useSession();
  const [tab, setTab] = useState<TabKey>(() => (view === 'community' ? 'chat' : 'balls'));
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
  const [analystRevision, setAnalystRevision] = useState(0);
  const commentarySeqRef = useRef(0);
  const commentaryAnalyzingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [predInnings, setPredInnings] = useState(1);
  const [predOver, setPredOver] = useState(1);
  const [predBucket, setPredBucket] = useState<'0-5' | '6-10' | '11+'>('6-10');
  const [predMsg, setPredMsg] = useState<string | null>(null);
  const [predOk, setPredOk] = useState(false);
  const [predSubmitting, setPredSubmitting] = useState(false);
  const [myPredictions, setMyPredictions] = useState<PredictionRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedOnceRef = useRef(false);

  const visibleTabs = TAB_DEFS.filter(item =>
    (view === 'community' ? COMMUNITY_TAB_IDS : MATCH_TAB_IDS).includes(item.id)
  );
  const activeTabIndex = visibleTabs.findIndex(item => item.id === tab);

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
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const d = await res.json();
      setLeaderboard(Array.isArray(d.entries) ? d.entries : []);
    }
  }, [matchId]);

  const loadChat = useCallback(async () => {
    const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=50`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const d = await res.json();
      setChatMessages(Array.isArray(d.messages) ? [...d.messages].reverse() : []);
    }
  }, [matchId]);

  const loadCommentary = useCallback(
    async (since?: number) => {
      const isCatchUp = since !== undefined;
      let cursor = Math.max(0, since ?? 0);
      const incoming: CommentaryCardData[] = [];
      let finalStatus: { analyzing?: boolean; temporarilyUnavailable?: boolean } = {};
      try {
        // Reconnect pages are ascending by event sequence; keep advancing until all missed items arrive.
        for (let page = 0; page < (isCatchUp ? 20 : 1); page += 1) {
          const query = isCatchUp ? `?since=${cursor}&limit=50` : '?limit=20';
          const res = await fetch(
            `/api/matches/${encodeURIComponent(matchId)}/commentary${query}`,
            { cache: 'no-store' }
          );
          if (!res.ok) {
            // Never leave a permanent "analyzing" state when the request fails.
            setCommentaryAnalyzing(false);
            return;
          }
          const data = await res.json();
          const rows = Array.isArray(data.commentary)
            ? (data.commentary as CommentaryCardData[])
            : [];
          incoming.push(...rows);
          finalStatus = data;
          if (!isCatchUp || !data.hasMore || rows.length === 0) break;
          const nextCursor = Math.max(
            cursor,
            ...rows.map(item => Number(item.eventSequence) || 0)
          );
          if (nextCursor <= cursor) break;
          cursor = nextCursor;
        }
      } catch {
        setCommentaryAnalyzing(false);
        return;
      }
      setCommentary(previous => {
        const byId = new Map(previous.map(item => [item.id, item]));
        for (const item of incoming) if (item?.id) byId.set(item.id, item);
        return [...byId.values()].sort((a, b) => a.eventSequence - b.eventSequence).slice(-50);
      });
      commentarySeqRef.current = Math.max(
        commentarySeqRef.current,
        incoming.reduce((max, item) => Math.max(max, Number(item.eventSequence) || 0), 0)
      );
      setCommentaryAnalyzing(Boolean(finalStatus.analyzing));
      setCommentaryUnavailable(Boolean(finalStatus.temporarilyUnavailable));
    },
    [matchId]
  );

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
    const isSilent = loadedOnceRef.current;
    if (isSilent) setRefreshing(true);
    else setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const ok = await loadDetailAndScorecard();
      if (!ok) return;

      const ballsRes = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/balls?since=0&limit=100`,
        { cache: 'no-store' }
      );
      if (ballsRes.ok) {
        const bd = (await ballsRes.json()) as MatchBallsResponse;
        setBalls(Array.isArray(bd.balls) ? [...bd.balls].reverse() : []);
        setLastSeq(prev => Math.max(prev, Number(bd.lastSeq ?? 0)));
      }
      await Promise.all([loadLeaderboard(), loadChat(), loadCommentary()]);
      loadedOnceRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load match.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [
    matchId,
    loadDetailAndScorecard,
    loadLeaderboard,
    loadChat,
    loadCommentary,
  ]);

  useEffect(() => {
    if (user?.id) void loadMyPredictions();
  }, [user?.id, loadMyPredictions]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    const allowedTabs = view === 'community' ? COMMUNITY_TAB_IDS : MATCH_TAB_IDS;
    setTab(
      requestedTab && allowedTabs.includes(requestedTab as TabKey)
        ? (requestedTab as TabKey)
        : view === 'community'
          ? 'chat'
          : 'balls'
    );
  }, [matchId, view]);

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
    onAnalystInsight: () => {
      setAnalystRevision(prev => prev + 1);
    },
    onLeaderboardUpdated: () => {
      void loadLeaderboard();
      if (user) void loadMyPredictions();
    },
    onMatchStatus: () => {
      void loadDetailAndScorecard();
    },
    onDemoSession: event => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('krikbuzz:demo-session-event', { detail: event }));
      }
      void loadDetailAndScorecard();
    },
  });

  useEffect(() => {
    if (connectionState === 'live') void loadCommentary(commentarySeqRef.current);
  }, [connectionState, loadCommentary]);

  useEffect(
    () => () => {
      if (commentaryAnalyzingTimerRef.current) clearTimeout(commentaryAnalyzingTimerRef.current);
    },
    []
  );

  // Keep the newest chat message in view while the chat tab is open.
  useEffect(() => {
    if (tab !== 'chat') return;
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tab, chatMessages.length]);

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
    const res = await fetch(
      `/api/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(msgId)}`,
      {
        method: 'DELETE',
        credentials: 'same-origin',
      }
    );
    if (res.ok) {
      setChatMessages(prev => prev.filter(m => m.id !== msgId));
    }
  };

  const handlePredict = async (e: FormEvent) => {
    e.preventDefault();
    setPredMsg(null);
    setPredSubmitting(true);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ innings: predInnings, over: predOver, bucket: predBucket }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setPredOk(false);
        setPredMsg(body?.error?.message || `Prediction failed (${res.status})`);
        return;
      }
      setPredOk(true);
      setPredMsg(`Prediction saved: Innings ${predInnings}, Over ${predOver} → ${predBucket} runs.`);
      void loadMyPredictions();
    } catch {
      setPredOk(false);
      setPredMsg('Network error. Please try again.');
    } finally {
      setPredSubmitting(false);
    }
  };

  const currentInningsCard = useMemo(() => {
    if (!scorecard) return null;
    const currentNumber = match?.currentInnings?.inningsNumber;
    return (
      scorecard.innings.find(inn => inn.inningsNumber === currentNumber) ??
      scorecard.innings[scorecard.innings.length - 1] ??
      null
    );
  }, [scorecard, match?.currentInnings?.inningsNumber]);

  const atCrease = useMemo(
    () => (currentInningsCard?.batters ?? []).filter(b => !b.isOut).slice(0, 2),
    [currentInningsCard]
  );

  const recentBalls = useMemo(() => balls.slice(0, 6).reverse(), [balls]);

  const ballOverGroups = useMemo(() => {
    const groups: Array<{ over: number | null; balls: BallEventPayload[] }> = [];
    for (const ball of balls) {
      const over = ball.overNumber ?? null;
      const latestGroup = groups[groups.length - 1];
      if (latestGroup?.over === over) latestGroup.balls.push(ball);
      else groups.push({ over, balls: [ball] });
    }
    return {
      currentOver: groups[0]?.over ?? null,
      currentBalls: groups[0]?.balls ?? [],
      history: groups.slice(1),
    };
  }, [balls]);

  const chase = useMemo(() => {
    const cur = match?.currentInnings;
    if (!cur || cur.targetRuns === null || !match) return null;
    const maxOvers = FORMAT_MAX_OVERS[match.format];
    const need = Math.max(0, cur.targetRuns - cur.runs);
    const ballsLeft = maxOvers !== undefined ? Math.max(0, maxOvers * 6 - cur.legalBalls) : null;
    const requiredRate =
      ballsLeft !== null && ballsLeft > 0 && need > 0 ? (need * 6) / ballsLeft : null;
    return { need, ballsLeft, requiredRate };
  }, [match]);

  const crr = useMemo(() => {
    const cur = match?.currentInnings;
    if (!cur || cur.legalBalls <= 0) return null;
    return (cur.runs * 6) / cur.legalBalls;
  }, [match]);

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % visibleTabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + visibleTabs.length) % visibleTabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = visibleTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setTab(visibleTabs[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1280px] px-3 py-4 sm:px-6 sm:py-6">
        <div className="mb-4 h-10 w-28 animate-pulse rounded-lg bg-kb-elevated motion-reduce:animate-none" />
        <div className="mb-5 h-64 animate-pulse rounded-xl bg-kb-elevated motion-reduce:animate-none" />
        <div className="mb-5 h-36 animate-pulse rounded-xl bg-kb-elevated motion-reduce:animate-none" />
        <div className="flex gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-11 flex-1 animate-pulse rounded-lg bg-kb-elevated motion-reduce:animate-none"
            />
          ))}
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-12 sm:px-6 sm:py-16">
        <EmptyState
          title="Match not found"
          description={`No match with identifier "${matchId}" exists.`}
          action={
            <Link href="/" className={CTA_LINK_CLASS}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Match Centre
            </Link>
          }
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-12 sm:px-6 sm:py-16">
        <ErrorState
          title="Unable to load match"
          message={error}
          onRetry={() => void loadAll()}
          homeLink
        />
      </div>
    );
  }

  const connectionLabel =
    connectionState === 'live'
      ? 'WS Live'
      : connectionState === 'reconnecting'
        ? 'Reconnecting…'
        : connectionState === 'connecting'
          ? 'Connecting…'
          : 'Offline';

  return (
    <div className="mx-auto max-w-[1280px] px-3 py-4 sm:px-6 sm:py-6">
      {view === 'match' ? (
        <>
      {/* Utility bar */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link
          href="/"
          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-kb-fg-secondary transition-colors hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All matches
        </Link>
        <div className="flex items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-semibold',
              connectionState === 'live'
                ? 'border-kb-success-border bg-kb-success-bg text-kb-success'
                : connectionState === 'reconnecting'
                  ? 'border-kb-warning-border bg-kb-warning-bg text-kb-warning'
                  : 'border-kb-border bg-kb-elevated text-kb-fg-muted'
            )}
          >
            {connectionState === 'live' ? (
              <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {connectionLabel}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={refreshing}
            loadingText="Refreshing"
            aria-label="Refresh match"
            onClick={() => void loadAll()}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </div>

      {/* Broadcast scoreboard */}
      <section aria-label="Match scoreboard" className="kb-scoreboard mb-5 rounded-xl p-4 shadow-md sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {match ? <MatchStatusBadge status={match.status} /> : null}
            {match ? (
              <span className="inline-flex items-center rounded-md border border-kb-score-border px-2 py-1 font-mono text-[11px] font-semibold uppercase leading-none text-kb-score-muted">
                {match.format.toUpperCase()}
              </span>
            ) : null}
          </div>
          <span className="font-mono text-[11px] tabular-nums text-kb-score-muted">
            seq #{lastSeq}
          </span>
        </div>

        <h1 className="mt-2.5 text-xl font-bold leading-tight tracking-tight text-kb-score-fg sm:text-3xl lg:text-4xl">
          {match?.matchName ?? matchId}
        </h1>
        {match?.result ? (
          <p className="mt-1.5 text-sm font-semibold text-kb-score-accent">
            {match.result.resultDescription}
          </p>
        ) : null}

        {match?.teams?.length ? (
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {match.teams.map(team => {
              const cur = match.currentInnings;
              const isBatting = Boolean(cur && cur.battingTeamId === team.id);
              const matchOver = match.status === 'completed' || match.status === 'abandoned';
              return (
                <div
                  key={team.id}
                  className={cn(
                    'flex min-w-0 items-center justify-between gap-3 rounded-lg border px-3 py-3 sm:px-4',
                    isBatting
                      ? 'border-kb-score-border bg-white/[0.07]'
                      : 'border-kb-score-border bg-transparent'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-kb-score-border bg-white/10 font-mono text-[11px] font-bold text-kb-score-fg">
                      {team.shortName.slice(0, 3).toUpperCase()}
                    </span>
                    <span className="truncate text-sm font-semibold text-kb-score-fg sm:text-base">
                      {team.name}
                    </span>
                  </div>
                  {isBatting && cur ? (
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="kb-score text-3xl font-bold leading-none text-kb-score-fg sm:text-4xl">
                        {cur.runs}/{cur.wickets}
                      </p>
                      <p className="mt-1 text-[11px] leading-none text-kb-score-muted">
                        {cur.overs} ov
                      </p>
                    </div>
                  ) : (
                    <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-kb-score-muted">
                      {matchOver ? '—' : 'Yet to bat'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}

        {match?.currentInnings ? (
          <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-kb-score-border pt-3 sm:grid-cols-4 sm:gap-3">
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
                Run rate
              </dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-kb-score-fg">
                {crr !== null ? formatRate(crr) : '—'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
                Target
              </dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-kb-score-fg">
                {match.currentInnings.targetRuns ?? '—'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
                Required rate
              </dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-kb-score-fg">
                {chase?.requiredRate != null ? formatRate(chase.requiredRate) : '—'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
                {chase?.ballsLeft !== null && chase?.ballsLeft !== undefined ? 'Balls left' : 'Innings'}
              </dt>
              <dd className="mt-0.5 text-base font-semibold tabular-nums text-kb-score-fg">
                {chase?.ballsLeft !== null && chase?.ballsLeft !== undefined
                  ? chase.ballsLeft
                  : match.currentInnings.inningsNumber}
              </dd>
            </div>
          </dl>
        ) : null}

        {chase && chase.need > 0 && match?.currentInnings && match.status !== 'completed' ? (
          <p className="mt-2.5 text-xs font-medium tabular-nums text-kb-score-muted">
            {match.currentInnings.battingTeamId
              ? match.teams.find(t => t.id === match.currentInnings?.battingTeamId)?.shortName ??
                'Batting side'
              : 'Batting side'}{' '}
            need <span className="font-bold text-kb-score-fg">{chase.need}</span>{' '}
            run{chase.need === 1 ? '' : 's'} from{' '}
            {chase.ballsLeft !== null ? (
              <>
                <span className="font-bold text-kb-score-fg">{chase.ballsLeft}</span> ball
                {chase.ballsLeft === 1 ? '' : 's'}
              </>
            ) : (
              'the remaining overs'
            )}
            .
          </p>
        ) : null}

        {atCrease.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-kb-score-border pt-3">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
              At the crease
            </span>
            {atCrease.map(b => (
              <span key={b.playerId} className="text-xs font-medium text-kb-score-fg">
                {b.name}{' '}
                <span className="tabular-nums text-kb-score-muted">
                  {b.runs} ({b.balls})
                </span>
              </span>
            ))}
          </div>
        ) : null}

        {recentBalls.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-kb-score-border pt-3">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-kb-score-muted">
              Recent balls
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {recentBalls.map((ball, i) => {
                const badge = ballBadge(ball);
                return (
                  <span
                    key={ball.id ?? `${ball.seq ?? i}`}
                    aria-label={describeBall(ball)}
                    title={describeBall(ball)}
                    className={cn(
                      'inline-flex h-7 min-w-[28px] items-center justify-center rounded-md px-1.5 text-xs font-bold tabular-nums',
                      badge.className
                    )}
                  >
                    {badge.label}
                  </span>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <AiCommentaryPanel
        commentary={commentary}
        analyzing={commentaryAnalyzing}
        temporarilyUnavailable={commentaryUnavailable}
      />

      {/* Compact AI Intelligence entry strip — never crowds the broadcast scoreboard */}
      <div className="mb-4 grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => setTab('analysis')}
          className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-kb-border bg-kb-surface px-2 py-2 text-xs font-semibold text-kb-fg transition-colors hover:border-kb-primary hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
        >
          <BarChart3 className="h-4 w-4 shrink-0 text-kb-primary" aria-hidden="true" />
          <span className="truncate">Analyst</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('ask')}
          className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-kb-border bg-kb-surface px-2 py-2 text-xs font-semibold text-kb-fg transition-colors hover:border-kb-warning hover:text-kb-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-kb-warning" aria-hidden="true" />
          <span className="truncate">Ask Match</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('voice')}
          className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-kb-border bg-kb-surface px-2 py-2 text-xs font-semibold text-kb-fg transition-colors hover:border-kb-info hover:text-kb-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
        >
          <Mic className="h-4 w-4 shrink-0 text-kb-info" aria-hidden="true" />
          <span className="truncate">Voice AI</span>
        </button>
      </div>
        </>
      ) : (
        <header className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-kb-border pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-kb-primary">Match community</p>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-kb-fg sm:text-2xl">
              {match?.matchName ?? matchId}
            </h1>
            <p className="mt-1 text-sm text-kb-fg-secondary">Predictions, leaderboard and fan chat</p>
          </div>
          <Link
            href={`/matches/${encodeURIComponent(matchId)}`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-kb-border-strong bg-kb-surface px-3 text-xs font-semibold text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Match centre
          </Link>
        </header>
      )}

      {/* Tabs */}
      <div className="mb-4 w-full max-w-[720px]">
        <div
          role="tablist"
          aria-label={view === 'community' ? 'Community sections' : 'Match sections'}
          className={cn(
            'relative grid w-full rounded-full border border-kb-border-strong bg-kb-elevated p-1',
            visibleTabs.length === 3 ? 'grid-cols-3' : visibleTabs.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          )}
        >
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-1 inset-y-1">
            <span
              className={cn(
                'block h-full rounded-full border bg-kb-surface shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none',
                visibleTabs.length === 3 ? 'w-1/3' : visibleTabs.length === 5 ? 'w-1/5' : 'w-1/4',
                tab === 'ask'
                  ? 'border-kb-warning'
                  : tab === 'voice'
                    ? 'border-kb-info'
                    : 'border-kb-primary'
              )}
              style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
            />
          </span>
          {visibleTabs.map(({ id, label, icon: Icon }, index) => {
            const active = tab === id;
            const displayLabel = id === 'chat' ? `Chat (${chatMessages.length})` : label;
            return (
              <button
                key={id}
                ref={el => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${id}`}
                aria-selected={active}
                aria-controls={`panel-${id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(id)}
                onKeyDown={event => handleTabKeyDown(event, index)}
                className={cn(
                  'relative z-10 flex min-h-[52px] min-w-0 cursor-pointer touch-manipulation flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[11px] font-semibold leading-tight transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring sm:min-h-[44px] sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-sm',
                  active
                    ? id === 'ask'
                      ? 'text-kb-warning'
                      : id === 'voice'
                        ? 'text-kb-info'
                        : 'text-kb-primary'
                    : 'text-kb-fg-secondary hover:bg-kb-elevated hover:text-kb-fg'
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
                <span className="max-w-full truncate">{displayLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'balls' ? (
        <div
          role="tabpanel"
          id="panel-balls"
          aria-labelledby="tab-balls"
          className="focus-visible:outline-none"
        >
          {balls.length === 0 ? (
            <EmptyState
              icon={<Clock className="h-6 w-6" aria-hidden="true" />}
              title="No deliveries recorded yet"
              description="When play or simulation starts, balls stream here live over WebSocket."
            />
          ) : (
            <div className="space-y-4">
              <section aria-labelledby="current-over-heading" className="space-y-2">
                <h2 id="current-over-heading" className="text-sm font-semibold text-kb-fg-secondary">
                  {ballOverGroups.currentOver === null
                    ? 'Current over'
                    : `Current over · Over ${ballOverGroups.currentOver}`}
                </h2>
                <ol className="space-y-2">
                  {ballOverGroups.currentBalls.map((ball, index) => (
                    <BallRow key={ball.id ?? `${ball.seq ?? index}`} ball={ball} />
                  ))}
                </ol>
              </section>

              {ballOverGroups.history.length > 0 ? (
                <section aria-labelledby="previous-overs-heading" className="space-y-2">
                  <h2 id="previous-overs-heading" className="text-sm font-semibold text-kb-fg-secondary">
                    Previous overs
                  </h2>
                  <div className="space-y-2">
                    {ballOverGroups.history.map(({ over, balls: overBalls }, index) => (
                      <details
                        key={`${over ?? 'unknown'}-${index}`}
                        className="group"
                      >
                        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-full border border-kb-border bg-kb-surface px-3 py-2.5 text-sm font-semibold text-kb-fg marker:content-none hover:bg-kb-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring sm:px-4 [&::-webkit-details-marker]:hidden">
                          <span>
                            {over === null ? 'Earlier deliveries' : `Over ${over}`}
                            <span className="ml-2 text-xs font-medium text-kb-fg-muted">
                              {overBalls.length} deliveries
                            </span>
                          </span>
                          <ChevronDown
                            className="h-4 w-4 shrink-0 text-kb-fg-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
                            aria-hidden="true"
                          />
                        </summary>
                        <ol className="mt-2 space-y-2 px-2">
                          {overBalls.map((ball, index) => (
                            <BallRow key={ball.id ?? `${ball.seq ?? index}`} ball={ball} />
                          ))}
                        </ol>
                      </details>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {tab === 'scorecard' ? (
        <div
          role="tabpanel"
          id="panel-scorecard"
          aria-labelledby="tab-scorecard"
          className="space-y-5 focus-visible:outline-none"
        >
          {!scorecard || scorecard.innings.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="h-6 w-6" aria-hidden="true" />}
              title="No scorecard yet"
              description="Batting and bowling figures appear once the innings begins."
            />
          ) : (
            scorecard.innings.map(inn => (
              <div key={inn.inningsId} className="overflow-hidden rounded-xl border border-kb-border bg-kb-surface">
                <div className="kb-scoreboard flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <h2 className="text-lg font-semibold tracking-tight text-kb-score-fg sm:text-xl">
                    {inn.battingTeam.name} — Innings {inn.inningsNumber}
                  </h2>
                  <span className="kb-score text-2xl font-bold leading-none text-kb-score-fg sm:text-3xl">
                    {inn.totalRuns}/{inn.totalWickets}
                    <span className="ml-2 font-sans text-xs font-medium text-kb-score-muted">
                      {inn.overs} ov · CRR {inn.runRate.toFixed(2)}
                    </span>
                  </span>
                </div>
                <div className="p-3 sm:p-4">
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label={`${inn.battingTeam.name} batting figures`}
                    className="overflow-x-auto rounded-lg border border-kb-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                  >
                    <table className="w-full min-w-[380px] text-left text-sm">
                      <caption className="sr-only">
                        Batting figures for {inn.battingTeam.name}, innings {inn.inningsNumber}
                      </caption>
                      <thead className="bg-kb-elevated">
                        <tr className="text-[11px] uppercase tracking-wide text-kb-fg-muted">
                          <th scope="col" className="px-3 py-2.5 font-semibold">
                            Batter
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                            R
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                            B
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                            4s
                          </th>
                          <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                            6s
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                            SR
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {inn.batters.map(b => (
                          <tr key={b.playerId} className="border-t border-kb-border">
                            <td className="px-3 py-2.5 font-medium text-kb-fg">
                              {b.name}{' '}
                              {b.isOut ? (
                                <span className="block text-[11px] font-normal text-kb-fg-muted sm:inline">
                                  ({b.dismissal})
                                </span>
                              ) : (
                                <span
                                  className="text-xs font-bold text-kb-success"
                                  aria-label="not out"
                                >
                                  *
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-2.5 text-right font-bold tabular-nums text-kb-fg">
                              {b.runs}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                              {b.balls}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                              {b.fours}
                            </td>
                            <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                              {b.sixes}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                              {b.strikeRate.toFixed(1)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-kb-fg-muted">
                    <span className="font-semibold text-kb-fg-secondary">
                      Extras {inn.extras.total}
                    </span>
                    <span className="tabular-nums">
                      wd {inn.extras.wides} · nb {inn.extras.no_balls} · b {inn.extras.byes} · lb{' '}
                      {inn.extras.leg_byes}
                    </span>
                  </div>

                  {inn.bowlers.length > 0 ? (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label={`${inn.battingTeam.name} bowling figures`}
                      className="mt-4 overflow-x-auto rounded-lg border border-kb-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                    >
                      <table className="w-full min-w-[380px] text-left text-sm">
                        <caption className="sr-only">
                          Bowling figures against {inn.battingTeam.name}, innings{' '}
                          {inn.inningsNumber}
                        </caption>
                        <thead className="bg-kb-elevated">
                          <tr className="text-[11px] uppercase tracking-wide text-kb-fg-muted">
                            <th scope="col" className="px-3 py-2.5 font-semibold">
                              Bowler
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                              O
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                              M
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                              R
                            </th>
                            <th scope="col" className="px-2.5 py-2.5 text-right font-semibold">
                              W
                            </th>
                            <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                              Econ
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {inn.bowlers.map(bw => (
                            <tr key={bw.playerId} className="border-t border-kb-border">
                              <td className="px-3 py-2.5 font-medium text-kb-fg">{bw.name}</td>
                              <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                                {bw.overs}
                              </td>
                              <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                                {bw.maidens}
                              </td>
                              <td className="px-2.5 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                                {bw.runsConceded}
                              </td>
                              <td className="px-2.5 py-2.5 text-right font-bold tabular-nums text-kb-fg">
                                {bw.wickets}
                              </td>
                              <td className="px-3 py-2.5 text-right tabular-nums text-kb-fg-secondary">
                                {bw.economy.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      ) : null}

      {tab === 'predictions' ? (
        <div
          role="tabpanel"
          id="panel-predictions"
          aria-labelledby="tab-predictions"
          className="grid grid-cols-1 gap-4 focus-visible:outline-none md:grid-cols-2"
        >
          <div className="kb-card p-4 sm:p-5">
            <h2 className="kb-section-title">Over Runs Prediction</h2>
            <p className="mt-1 text-xs text-kb-fg-muted">
              Free-to-play: 10 pts exact, 3 pts adjacent, 0 miss.
            </p>
            {user ? (
              <form onSubmit={handlePredict} className="mt-4 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="min-w-0">
                    <label htmlFor="pred-innings" className="kb-label text-xs">
                      Innings
                    </label>
                    <input
                      id="pred-innings"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={4}
                      value={predInnings}
                      onChange={e => setPredInnings(Number(e.target.value))}
                      className="kb-input mt-1 tabular-nums"
                    />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor="pred-over" className="kb-label text-xs">
                      Over
                    </label>
                    <input
                      id="pred-over"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={50}
                      value={predOver}
                      onChange={e => setPredOver(Number(e.target.value))}
                      className="kb-input mt-1 tabular-nums"
                    />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor="pred-bucket" className="kb-label text-xs">
                      Runs
                    </label>
                    <select
                      id="pred-bucket"
                      value={predBucket}
                      onChange={e =>
                        setPredBucket(e.target.value as '0-5' | '6-10' | '11+')
                      }
                      className="kb-input mt-1 tabular-nums"
                    >
                      <option value="0-5">0-5</option>
                      <option value="6-10">6-10</option>
                      <option value="11+">11+</option>
                    </select>
                  </div>
                </div>
                <Button
                  type="submit"
                  size="md"
                  className="w-full sm:w-auto"
                  loading={predSubmitting}
                  loadingText="Saving prediction"
                >
                  Submit Prediction
                </Button>
                {predMsg ? (
                  <Alert variant={predOk ? 'success' : 'danger'} role={predOk ? 'status' : 'alert'}>
                    {predMsg}
                  </Alert>
                ) : null}
              </form>
            ) : (
              <p className="mt-4 text-sm leading-6 text-kb-fg-muted">
                <Link
                  href="/login"
                  className="font-semibold text-kb-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                >
                  Sign in
                </Link>{' '}
                to submit predictions.
              </p>
            )}
          </div>
          <div className="kb-card p-4 sm:p-5">
            <h2 className="kb-section-title">My Predictions</h2>
            {myPredictions.length === 0 ? (
              <p className="mt-3 text-sm text-kb-fg-muted">No predictions submitted yet.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {myPredictions.map(p => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-kb-border bg-kb-elevated px-3 py-2.5 text-kb-fg"
                  >
                    <span className="tabular-nums">
                      Inn {p.innings} · Over {p.over} → <strong>{p.bucket}</strong>
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-kb-fg-muted">
                      {p.status}
                      {p.points !== null ? ` (+${p.points} pts)` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'leaderboard' ? (
        <div role="tabpanel" id="panel-leaderboard" aria-labelledby="tab-leaderboard">
          {leaderboard.length === 0 ? (
            <EmptyState
              icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
              title="No leaderboard entries yet"
              description="Settled predictions award points and populate this leaderboard."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-kb-border bg-kb-surface">
              <table className="w-full min-w-[340px] text-left text-sm">
                <caption className="sr-only">Match prediction leaderboard</caption>
                <thead className="bg-kb-elevated text-[11px] uppercase tracking-wide text-kb-fg-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-semibold sm:px-4">
                      Rank
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold sm:px-4">
                      Fan
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold sm:px-4">
                      Points
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold sm:px-4">
                      Exact
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold sm:px-4">
                      Settled
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map(e => {
                    const isMe = user?.id === e.userId;
                    return (
                      <tr
                        key={e.userId}
                        className={cn(
                          'border-t border-kb-border',
                          isMe && 'bg-kb-live-bg'
                        )}
                      >
                        <td className="px-3 py-3 font-bold tabular-nums text-kb-fg sm:px-4">
                          #{e.rank}
                        </td>
                        <td className="px-3 py-3 font-medium text-kb-fg sm:px-4">
                          <span className="break-words">{e.displayName}</span>
                          {isMe ? (
                            <span className="ml-1.5 text-[11px] font-semibold text-kb-primary">
                              (you)
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-right font-bold tabular-nums text-kb-primary sm:px-4">
                          {e.points}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-kb-fg-secondary sm:px-4">
                          {e.correctCount}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-kb-fg-secondary sm:px-4">
                          {e.settledCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {tab === 'chat' ? (
        <div
          role="tabpanel"
          id="panel-chat"
          aria-labelledby="tab-chat"
          className="overflow-hidden rounded-xl border border-kb-border bg-kb-surface focus-visible:outline-none"
        >
          <div className="flex items-center justify-between gap-2 border-b border-kb-border px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-kb-fg">
              <MessageSquare className="h-4 w-4 text-kb-primary" aria-hidden="true" />
              Live fan chat
            </h2>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-[11px] font-semibold',
                connectionState === 'live' ? 'text-kb-success' : 'text-kb-fg-muted'
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  connectionState === 'live' ? 'bg-kb-success' : 'bg-kb-fg-muted'
                )}
                aria-hidden="true"
              />
              {connectionState === 'live' ? 'Live updates on' : 'Updates paused'}
            </span>
          </div>

          <div
            ref={chatScrollRef}
            role="log"
            aria-live="polite"
            aria-label="Chat messages"
            className="max-h-[360px] space-y-3 overflow-y-auto overscroll-contain px-3 py-3 sm:max-h-[420px] sm:px-4"
          >
            {chatMessages.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-8 text-center">
                <span className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-kb-elevated text-kb-fg-muted">
                  <MessageSquare className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="text-sm text-kb-fg-muted">
                  No messages yet. Start the match conversation!
                </p>
              </div>
            ) : (
              chatMessages.map(m => (
                <div key={m.id} className="flex items-start gap-2.5">
                  <span
                    className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-kb-border bg-kb-elevated font-mono text-[10px] font-bold text-kb-fg-secondary"
                    aria-hidden="true"
                  >
                    {initialsFor(m.displayName)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-kb-fg">{m.displayName}</span>
                      <time
                        dateTime={m.createdAt}
                        className="text-[11px] tabular-nums text-kb-fg-muted"
                      >
                        {new Date(m.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                    </div>
                    <p className="mt-0.5 break-words rounded-lg rounded-tl-none border border-kb-border bg-kb-elevated px-3 py-2 text-sm leading-5 text-kb-fg-secondary">
                      {m.text}
                    </p>
                  </div>
                  {user?.role === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteChat(m.id)}
                      aria-label="Remove message"
                      className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kb-fg-muted transition-colors hover:bg-kb-danger-bg hover:text-kb-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="border-t border-kb-border p-3 sm:p-4">
            {user ? (
              <form onSubmit={handleSendChat} className="space-y-2">
                {chatError ? (
                  <Alert variant="danger" className="py-2 text-xs">
                    {chatError}
                  </Alert>
                ) : null}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={chatText}
                    onChange={e => setChatText(e.target.value)}
                    maxLength={500}
                    aria-label="Chat message"
                    placeholder="Share your reaction…"
                    className="kb-input min-w-0 flex-1"
                  />
                  <Button
                    type="submit"
                    size="md"
                    aria-label="Send message"
                    loading={chatSending}
                    disabled={!chatText.trim()}
                    className="shrink-0"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span className="hidden sm:inline">Send</span>
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-kb-fg-muted">
                <Link
                  href="/login"
                  className="font-semibold text-kb-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                >
                  Sign in
                </Link>{' '}
                to join the live fan chat.
              </p>
            )}
          </div>
        </div>
      ) : null}

      {tab === 'analysis' ? (
        <div
          role="tabpanel"
          id="panel-analysis"
          aria-labelledby="tab-analysis"
          className="focus-visible:outline-none"
        >
          <AiAnalystPanel
            matchId={matchId}
            isAuthenticated={Boolean(user)}
            liveSeq={lastSeq}
            realtimeRevision={analystRevision}
          />
        </div>
      ) : null}

      {tab === 'ask' ? (
        <div
          role="tabpanel"
          id="panel-ask"
          aria-labelledby="tab-ask"
          className="focus-visible:outline-none"
        >
          <AskMatchPanel matchId={matchId} isAuthenticated={Boolean(user)} />
        </div>
      ) : null}

      {tab === 'voice' ? (
        <div
          role="tabpanel"
          id="panel-voice"
          aria-labelledby="tab-voice"
          className="focus-visible:outline-none"
        >
          <VoiceAssistantPanel matchId={matchId} isAuthenticated={Boolean(user)} />
        </div>
      ) : null}
    </div>
  );
}
