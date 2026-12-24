'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Play, Pause, Square, RotateCcw, Plus, ShieldAlert, RefreshCw, Sparkles } from 'lucide-react';
import type { ListMatchesResponse, MatchFormat, MatchSummary } from '@/types/api';
import { Button, ErrorState } from '@/components/ui/States';
import { FormatBadge, MatchStatusBadge } from '@/components/ui/Badge';

interface TeamOption {
  id: string;
  name: string;
  shortName: string;
}

export function AdminConsoleClient() {
  const [authState, setAuthState] = useState<'loading' | 'admin' | 'denied'>('loading');
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [teamName, setTeamName] = useState('');
  const [teamShort, setTeamShort] = useState('');

  const [publicId, setPublicId] = useState('');
  const [matchName, setMatchName] = useState('');
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('t20');
  const [team1Id, setTeam1Id] = useState('');
  const [team2Id, setTeam2Id] = useState('');
  const [intervalMs, setIntervalMs] = useState(3000);

  const loadData = useCallback(async () => {
    const meRes = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
    if (!meRes.ok) {
      setAuthState('denied');
      return;
    }
    const me = await meRes.json();
    if (me?.user?.role !== 'admin') {
      setAuthState('denied');
      return;
    }
    setAuthState('admin');

    const [tRes, mRes] = await Promise.all([
      fetch('/api/teams', { cache: 'no-store' }),
      fetch('/api/matches?page=1&pageSize=50', { cache: 'no-store' }),
    ]);
    if (tRes.ok) {
      const td = await tRes.json();
      const list = Array.isArray(td.teams) ? td.teams : [];
      setTeams(list);
      if (list[0] && !team1Id) setTeam1Id(list[0].id);
      if (list[1] && !team2Id) setTeam2Id(list[1].id);
    }
    if (mRes.ok) {
      const md = (await mRes.json()) as ListMatchesResponse;
      setMatches(Array.isArray(md.matches) ? md.matches : []);
    }
  }, [team1Id, team2Id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setFeedback(null);
    const res = await fetch('/api/teams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ name: teamName, shortName: teamShort }),
    });
    const b = await res.json().catch(() => null);
    if (!res.ok) return setErrMsg(b?.error?.message || 'Failed to create team');
    setTeamName('');
    setTeamShort('');
    setFeedback(`Created team ${b.name} (${b.shortName}).`);
    void loadData();
  };

  const handleCreateMatch = async (e: FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setFeedback(null);
    const res = await fetch('/api/matches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        publicId,
        matchName,
        matchFormat,
        source: 'simulator',
        team1Id,
        team2Id,
      }),
    });
    const b = await res.json().catch(() => null);
    if (!res.ok) return setErrMsg(b?.error?.message || 'Failed to create match');
    setPublicId('');
    setMatchName('');
    setFeedback(`Created simulated match "${b.id}".`);
    void loadData();
  };

  const runSimAction = async (id: string, action: 'start' | 'pause' | 'resume' | 'stop') => {
    setErrMsg(null);
    setFeedback(null);
    const res = await fetch(`/api/matches/${encodeURIComponent(id)}/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ action, intervalMs }),
    });
    const b = await res.json().catch(() => null);
    if (!res.ok) return setErrMsg(b?.error?.message || `Action ${action} failed`);
    setFeedback(`Match "${id}": simulator → ${b.simulatorStatus} (gen ${b.ownershipGeneration}).`);
    void loadData();
  };

  const runToss = async (m: MatchSummary) => {
    if (!m.teams[0]) return;
    setErrMsg(null);
    const res = await fetch(`/api/matches/${encodeURIComponent(m.id)}/toss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ winnerTeamId: m.teams[0].id, decision: 'bat_first' }),
    });
    const b = await res.json().catch(() => null);
    if (!res.ok) return setErrMsg(b?.error?.message || 'Toss failed');
    setFeedback(`Toss recorded for "${m.id}": ${m.teams[0].shortName} chose bat first.`);
    void loadData();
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
          message="Sign in with an administrator account to create matches or control the live ball simulator."
          homeLink
        />
        <div className="mt-4 text-center">
          <Link
            href="/login"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-kb-primary px-4 py-2 text-sm font-semibold text-white hover:bg-kb-primary-hover"
          >
            <ShieldAlert className="h-4 w-4" /> Sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-3 py-6 sm:space-y-8 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-3xl tracking-wide text-kb-fg sm:text-4xl">
            Admin Match &amp; Simulator Console
          </h1>
          <p className="text-sm text-kb-fg-muted">
            Manage teams, create simulated matches, record tosses, and control the 3-second simulator.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Link
            href="/admin/ai-lab"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-kb-border bg-kb-surface px-3 py-1.5 text-sm font-semibold text-kb-fg hover:bg-kb-elevated"
          >
            <Sparkles className="h-4 w-4 text-kb-primary" aria-hidden="true" /> Gnani AI Lab
          </Link>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        </div>
      </div>

      {feedback ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
        >
          {feedback}
        </div>
      ) : null}
      {errMsg ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
        >
          {errMsg}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={handleCreateTeam} className="space-y-3 rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-5">
          <h2 className="font-heading text-2xl text-kb-fg">Create Team</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              required
              value={teamName}
              onChange={e => setTeamName(e.target.value)}
              placeholder="Team name"
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary sm:col-span-2"
            />
            <input
              required
              value={teamShort}
              onChange={e => setTeamShort(e.target.value)}
              placeholder="IND"
              maxLength={10}
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm uppercase text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
            />
          </div>
          <Button type="submit" size="sm" className="w-full sm:w-auto">
            <Plus className="h-4 w-4" /> Add Team
          </Button>
        </form>

        <form onSubmit={handleCreateMatch} className="space-y-3 rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-5">
          <h2 className="font-heading text-2xl text-kb-fg">Create Simulated Match</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              required
              value={publicId}
              onChange={e => setPublicId(e.target.value)}
              placeholder="slug (e.g. demo-2)"
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
            />
            <select
              value={matchFormat}
              onChange={e => setMatchFormat(e.target.value as MatchFormat)}
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            >
              <option value="t10">T10</option>
              <option value="t20">T20</option>
              <option value="odi">ODI</option>
              <option value="t50">T50</option>
              <option value="test">Test</option>
            </select>
          </div>
          <input
            required
            value={matchName}
            onChange={e => setMatchName(e.target.value)}
            placeholder="Match title"
            className="w-full rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
          />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              required
              value={team1Id}
              onChange={e => setTeam1Id(e.target.value)}
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            >
              <option value="">Team 1</option>
              {teams.map(t => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select
              required
              value={team2Id}
              onChange={e => setTeam2Id(e.target.value)}
              className="rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            >
              <option value="">Team 2</option>
              {teams.map(t => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm" className="w-full sm:w-auto">
            <Plus className="h-4 w-4" /> Create Match
          </Button>
        </form>
      </div>

      <section className="rounded-xl border border-kb-border bg-kb-surface p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-heading text-2xl text-kb-fg">Matches &amp; Simulator Control</h2>
          <label className="flex items-center gap-2 text-xs font-semibold text-kb-fg-muted">
            Interval (ms)
            <input
              type="number"
              min={500}
              max={60000}
              step={500}
              value={intervalMs}
              onChange={e => setIntervalMs(Number(e.target.value))}
              className="w-24 rounded-lg border-kb-border-strong bg-kb-input text-xs text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
            />
          </label>
        </div>

        {matches.length === 0 ? (
          <p className="text-sm text-kb-fg-muted">No matches in database yet. Create one above.</p>
        ) : (
          <div className="space-y-3">
            {matches.map(m => (
              <div
                key={m.matchUuid}
                className="flex flex-col gap-3 rounded-xl border border-kb-border bg-kb-elevated/40 p-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MatchStatusBadge status={m.status} />
                    <FormatBadge format={m.format} />
                    <Link
                      href={`/matches/${encodeURIComponent(m.id)}`}
                      className="break-words font-semibold text-kb-fg hover:text-kb-primary"
                    >
                      {m.matchName} ({m.id})
                    </Link>
                  </div>
                  <p className="mt-1 text-xs text-kb-fg-muted">
                    Seq #{m.lastSeq}{m.score ? ` · ${m.score.runs}/${m.score.wickets} (${m.score.overs} ov)` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {m.status === 'scheduled' ? (
                    <Button type="button" variant="secondary" size="sm" onClick={() => void runToss(m)}>
                      Record Toss
                    </Button>
                  ) : null}
                  {m.source === 'simulator' ? (
                    <>
                      <Button type="button" size="sm" onClick={() => void runSimAction(m.id, 'start')}>
                        <Play className="h-3.5 w-3.5" /> Start
                      </Button>
                      <Button type="button" variant="secondary" size="sm" onClick={() => void runSimAction(m.id, 'pause')}>
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </Button>
                      <Button type="button" variant="secondary" size="sm" onClick={() => void runSimAction(m.id, 'resume')}>
                        <RotateCcw className="h-3.5 w-3.5" /> Resume
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => void runSimAction(m.id, 'stop')}>
                        <Square className="h-3.5 w-3.5" /> Stop
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
