'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Play, Pause, Square, RotateCcw, Plus, ShieldAlert, RefreshCw, Sparkles } from 'lucide-react';
import type { ListMatchesResponse, MatchFormat, MatchSummary } from '@/types/api';
import { Button, ErrorState } from '@/components/ui/States';
import { Alert } from '@/components/ui/Alert';
import { FormatBadge, MatchStatusBadge } from '@/components/ui/Badge';

interface TeamOption {
  id: string;
  name: string;
  shortName: string;
}

const LINK_BUTTON_CLASS =
  'inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-kb-border-strong bg-kb-surface px-3 text-sm font-semibold text-kb-fg transition-colors hover:bg-kb-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring focus-visible:ring-offset-2 focus-visible:ring-offset-kb-bg';

export function AdminConsoleClient() {
  const [authState, setAuthState] = useState<'loading' | 'admin' | 'denied'>('loading');
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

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
    setBusyKey('create-team');
    try {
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
    } catch {
      setErrMsg('Network error while creating team.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateMatch = async (e: FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setFeedback(null);
    setBusyKey('create-match');
    try {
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
    } catch {
      setErrMsg('Network error while creating match.');
    } finally {
      setBusyKey(null);
    }
  };

  const runSimAction = async (id: string, action: 'start' | 'pause' | 'resume' | 'stop') => {
    setErrMsg(null);
    setFeedback(null);
    setBusyKey(`${id}:${action}`);
    try {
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
    } catch {
      setErrMsg(`Network error while running ${action}.`);
    } finally {
      setBusyKey(null);
    }
  };

  const runToss = async (m: MatchSummary) => {
    if (!m.teams[0]) return;
    setErrMsg(null);
    setBusyKey(`${m.id}:toss`);
    try {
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
    } catch {
      setErrMsg('Network error while recording toss.');
    } finally {
      setBusyKey(null);
    }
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
          message="Sign in with an administrator account to create matches or control the live ball simulator."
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

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 px-3 py-4 sm:space-y-7 sm:px-6 sm:py-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold leading-tight tracking-tight text-kb-fg min-[375px]:text-3xl sm:text-4xl">
            Admin Match &amp; Simulator Console
          </h1>
          <p className="mt-0.5 text-sm text-kb-fg-muted">
            Manage teams, create simulated matches, record tosses, and control the 3-second simulator.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <Link href="/admin/ai-lab" className={LINK_BUTTON_CLASS}>
            <Sparkles className="h-4 w-4 text-kb-primary" aria-hidden="true" /> Gnani AI Lab
          </Link>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
          </Button>
        </div>
      </div>

      {feedback ? (
        <Alert variant="success" role="status">
          {feedback}
        </Alert>
      ) : null}
      {errMsg ? (
        <Alert variant="danger" role="alert">
          {errMsg}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form onSubmit={handleCreateTeam} className="kb-card space-y-3 p-4 sm:p-5">
          <h2 className="kb-section-title">Create Team</h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="admin-team-name" className="kb-label text-xs">
                Team name
              </label>
              <input
                id="admin-team-name"
                required
                value={teamName}
                onChange={e => setTeamName(e.target.value)}
                placeholder="Team name"
                className="kb-input mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-team-short" className="kb-label text-xs">
                Short code
              </label>
              <input
                id="admin-team-short"
                required
                value={teamShort}
                onChange={e => setTeamShort(e.target.value)}
                placeholder="IND"
                maxLength={10}
                className="kb-input mt-1 uppercase"
              />
            </div>
          </div>
          <Button type="submit" size="md" className="w-full sm:w-auto" loading={busyKey === 'create-team'} loadingText="Adding team">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add Team
          </Button>
        </form>

        <form onSubmit={handleCreateMatch} className="kb-card space-y-3 p-4 sm:p-5">
          <h2 className="kb-section-title">Create Simulated Match</h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor="admin-match-slug" className="kb-label text-xs">
                Public slug
              </label>
              <input
                id="admin-match-slug"
                required
                value={publicId}
                onChange={e => setPublicId(e.target.value)}
                placeholder="slug (e.g. demo-2)"
                className="kb-input mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-match-format" className="kb-label text-xs">
                Format
              </label>
              <select
                id="admin-match-format"
                value={matchFormat}
                onChange={e => setMatchFormat(e.target.value as MatchFormat)}
                className="kb-input mt-1"
              >
                <option value="t10">T10</option>
                <option value="t20">T20</option>
                <option value="odi">ODI</option>
                <option value="t50">T50</option>
                <option value="test">Test</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="admin-match-title" className="kb-label text-xs">
              Match title
            </label>
            <input
              id="admin-match-title"
              required
              value={matchName}
              onChange={e => setMatchName(e.target.value)}
              placeholder="Match title"
              className="kb-input mt-1"
            />
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label htmlFor="admin-team1" className="kb-label text-xs">
                Team 1
              </label>
              <select
                id="admin-team1"
                required
                value={team1Id}
                onChange={e => setTeam1Id(e.target.value)}
                className="kb-input mt-1"
              >
                <option value="">Team 1</option>
                {teams.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="admin-team2" className="kb-label text-xs">
                Team 2
              </label>
              <select
                id="admin-team2"
                required
                value={team2Id}
                onChange={e => setTeam2Id(e.target.value)}
                className="kb-input mt-1"
              >
                <option value="">Team 2</option>
                {teams.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Button
            type="submit"
            size="md"
            className="w-full sm:w-auto"
            loading={busyKey === 'create-match'}
            loadingText="Creating match"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Create Match
          </Button>
        </form>
      </div>

      <section className="kb-card p-4 sm:p-5">
        <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="kb-section-title">Matches &amp; Simulator Control</h2>
          <div className="flex items-center gap-2">
            <label htmlFor="admin-interval" className="kb-label shrink-0 text-xs">
              Interval (ms)
            </label>
            <input
              id="admin-interval"
              type="number"
              inputMode="numeric"
              min={500}
              max={60000}
              step={500}
              value={intervalMs}
              onChange={e => setIntervalMs(Number(e.target.value))}
              className="kb-input w-24 min-h-[40px] py-1 text-xs tabular-nums"
            />
          </div>
        </div>

        {matches.length === 0 ? (
          <p className="text-sm text-kb-fg-muted">No matches in database yet. Create one above.</p>
        ) : (
          <div className="space-y-3">
            {matches.map(m => (
              <div
                key={m.matchUuid}
                className="flex flex-col gap-3 rounded-xl border border-kb-border bg-kb-elevated p-3.5 sm:p-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MatchStatusBadge status={m.status} />
                    <FormatBadge format={m.format} />
                    <Link
                      href={`/matches/${encodeURIComponent(m.id)}`}
                      className="break-words text-sm font-semibold text-kb-fg hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                    >
                      {m.matchName} ({m.id})
                    </Link>
                  </div>
                  <p className="mt-1 text-xs tabular-nums text-kb-fg-muted">
                    Seq #{m.lastSeq}
                    {m.score ? ` · ${m.score.runs}/${m.score.wickets} (${m.score.overs} ov)` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {m.status === 'scheduled' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={busyKey === `${m.id}:toss`}
                      loadingText="Recording"
                      onClick={() => void runToss(m)}
                    >
                      Record Toss
                    </Button>
                  ) : null}
                  {m.source === 'simulator' ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        loading={busyKey === `${m.id}:start`}
                        loadingText="Starting"
                        onClick={() => void runSimAction(m.id, 'start')}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" /> Start
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={busyKey === `${m.id}:pause`}
                        loadingText="Pausing"
                        onClick={() => void runSimAction(m.id, 'pause')}
                      >
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" /> Pause
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        loading={busyKey === `${m.id}:resume`}
                        loadingText="Resuming"
                        onClick={() => void runSimAction(m.id, 'resume')}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Resume
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        loading={busyKey === `${m.id}:stop`}
                        loadingText="Stopping"
                        onClick={() => void runSimAction(m.id, 'stop')}
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" /> Stop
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
