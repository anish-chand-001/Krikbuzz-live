'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Globe2, RotateCcw, Send, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';

type LanguagePreference = 'auto' | 'english' | 'romanized_hindi' | 'hinglish' | 'devanagari_hindi';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language?: string | null;
  responseStyle?: string | null;
  intent?: string | null;
  snapshotSeq?: number | null;
  source?: string | null;
  isHypothetical?: boolean;
  suggestedFollowUps?: string[];
  createdAt: string;
}

const SUGGESTIONS = [
  { label: 'What is the required run rate?', lang: 'EN' },
  { label: 'Kitne run har over mein chahiye jeetne ke liye?', lang: 'Hinglish' },
  { label: 'अभी कितने विकेट बचे हैं?', lang: 'हिंदी' },
  { label: 'Agar next over mein 15 runs aaye toh required run rate kya hoga?', lang: 'What-if' },
  { label: 'Pichle over mein kya hua?', lang: 'Hinglish' },
];

const STYLE_LABELS: Record<string, string> = {
  english: 'English',
  romanized_hindi: 'Roman Hindi',
  hinglish: 'Hinglish',
  devanagari_hindi: 'हिंदी',
};

export function AskMatchPanel({
  matchId,
  isAuthenticated,
}: {
  matchId: string;
  isAuthenticated: boolean;
}) {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState<LanguagePreference>('auto');
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadLatestConversation = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingHistory(true);
    try {
      const res = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/ask/conversations`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      const first = Array.isArray(data.conversations) ? data.conversations[0] : null;
      if (!first?.id) return;

      const detailRes = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/ask/conversations/${encodeURIComponent(first.id)}?limit=30`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      if (!detailRes.ok) return;
      const detail = await detailRes.json();
      setConversationId(first.id);
      if (detail.conversation?.preferredLanguage) {
        setPreferredLanguage(detail.conversation.preferredLanguage as LanguagePreference);
      }
      setHasMore(Boolean(detail.hasMore));
      setNextBefore(typeof detail.nextBefore === 'string' ? detail.nextBefore : null);
      setMessages(Array.isArray(detail.messages) ? (detail.messages as ChatTurn[]) : []);
    } finally {
      setLoadingHistory(false);
    }
  }, [matchId, isAuthenticated]);

  const loadOlderMessages = async () => {
    if (!conversationId || !nextBefore) return;
    const res = await fetch(
      `/api/matches/${encodeURIComponent(matchId)}/ask/conversations/${encodeURIComponent(conversationId)}?limit=30&before=${encodeURIComponent(nextBefore)}`,
      { credentials: 'same-origin', cache: 'no-store' }
    );
    if (!res.ok) return;
    const detail = await res.json();
    const older = Array.isArray(detail.messages) ? (detail.messages as ChatTurn[]) : [];
    setMessages(prev => {
      const seen = new Set(prev.map(m => m.id));
      return [...older.filter(m => !seen.has(m.id)), ...prev];
    });
    setHasMore(Boolean(detail.hasMore));
    setNextBefore(typeof detail.nextBefore === 'string' ? detail.nextBefore : null);
  };

  const handleLanguageChange = async (next: LanguagePreference) => {
    setPreferredLanguage(next);
    if (!conversationId || !isAuthenticated) return;
    await fetch(
      `/api/matches/${encodeURIComponent(matchId)}/ask/conversations/${encodeURIComponent(conversationId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ preferredLanguage: next }),
      }
    ).catch(() => undefined);
  };

  const handleDeleteConversation = async () => {
    if (!conversationId || !isAuthenticated) {
      setConversationId(null);
      setMessages([]);
      return;
    }
    const res = await fetch(
      `/api/matches/${encodeURIComponent(matchId)}/ask/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE', credentials: 'same-origin' }
    );
    if (res.ok) {
      setConversationId(null);
      setMessages([]);
      setHasMore(false);
      setNextBefore(null);
    } else {
      setError('Could not delete conversation. Please retry.');
    }
  };

  useEffect(() => {
    void loadLatestConversation();
  }, [loadLatestConversation]);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    endRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
  }, [messages.length, sending]);

  const submitQuestion = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || !isAuthenticated || sending) return;

    setError(null);
    setSending(true);

    const optimisticUser: ChatTurn = {
      id: `local-u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessages(prev => [...prev, optimisticUser]);
    setQuestion('');

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          question: trimmed,
          preferredLanguage,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setMessages(prev => prev.filter(m => m.id !== optimisticUser.id));
        setQuestion(trimmed);
        setError(body?.error?.message || `Unable to get an answer (${res.status}).`);
        return;
      }

      setConversationId(body.conversationId);
      const assistantTurn: ChatTurn = {
        id: body.messageId,
        role: 'assistant',
        text: body.answer,
        language: body.language,
        responseStyle: body.responseStyle,
        intent: body.intent,
        snapshotSeq: body.snapshotSeq,
        source: body.source,
        isHypothetical: Boolean(body.isHypothetical),
        suggestedFollowUps: Array.isArray(body.suggestedFollowUps) ? body.suggestedFollowUps : [],
        createdAt: body.createdAt,
      };
      setMessages(prev => [...prev, assistantTurn]);
    } catch {
      setMessages(prev => prev.filter(m => m.id !== optimisticUser.id));
      setQuestion(trimmed);
      setError('Network error while asking the match assistant. Please retry.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const handleNewConversation = () => {
    setConversationId(null);
    setMessages([]);
    setError(null);
  };

  const latestFollowUps = [...messages]
    .reverse()
    .find(m => m.role === 'assistant' && m.suggestedFollowUps?.length)
    ?.suggestedFollowUps ?? [];

  return (
    <section
      aria-labelledby="ask-match-heading"
      className="flex flex-col rounded-2xl border border-kb-border bg-kb-surface p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-kb-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 shrink-0 text-kb-primary" aria-hidden="true" />
            <h2 id="ask-match-heading" className="text-2xl font-bold tracking-tight text-kb-fg">
              Ask the Match
            </h2>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-kb-fg-muted">
            <span className="inline-flex items-center gap-1 font-medium text-kb-fg-secondary">
              <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
              Ask in English
            </span>
            <span aria-hidden="true">·</span>
            <span>Hindi mein poochhein</span>
            <span aria-hidden="true">·</span>
            <span>हिंदी में पूछें।</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="ask-language-select">
            Response language preference
          </label>
          <select
            id="ask-language-select"
            value={preferredLanguage}
            onChange={e => void handleLanguageChange(e.target.value as LanguagePreference)}
            className="min-h-[44px] rounded-lg border border-kb-border-strong bg-kb-input py-1 pl-2.5 pr-7 text-xs font-medium text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
          >
            <option value="auto">Auto language</option>
            <option value="english">English</option>
            <option value="romanized_hindi">Roman Hindi</option>
            <option value="hinglish">Hinglish</option>
            <option value="devanagari_hindi">हिंदी (Devanagari)</option>
          </select>
          {messages.length > 0 ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleNewConversation}
                aria-label="Start new conversation"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">New chat</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleDeleteConversation()}
                aria-label="Delete conversation"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Messages area */}
      <div
        className="my-4 max-h-[420px] min-h-[200px] space-y-3 overflow-y-auto pr-1"
        aria-live="polite"
      >
        {hasMore ? (
          <div className="flex justify-center pb-1">
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadOlderMessages()}>
              Load earlier messages
            </Button>
          </div>
        ) : null}
        {loadingHistory ? (
          <div className="space-y-2.5">
            <div className="h-12 w-3/4 animate-pulse rounded-xl bg-kb-elevated" />
            <div className="ml-auto h-10 w-1/2 animate-pulse rounded-xl bg-kb-elevated" />
          </div>
        ) : messages.length === 0 ? (
          <div className="py-4">
            <p className="text-sm font-medium text-kb-fg-secondary">
              Try asking about scores, run rate, wickets, players, or tactics in your preferred language:
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTIONS.map(s => (
                <button
                  key={s.label}
                  type="button"
                  disabled={!isAuthenticated || sending}
                  onClick={() => void submitQuestion(s.label)}
                  className={cn(
                    'inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border border-kb-border bg-kb-elevated px-3 py-1.5 text-left text-xs font-medium text-kb-fg transition-colors hover:border-kb-primary hover:text-kb-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring disabled:cursor-not-allowed disabled:opacity-60'
                  )}
                >
                  <span className="rounded bg-kb-surface px-1.5 py-0.5 text-[10px] font-bold text-kb-fg-muted">
                    {s.lang}
                  </span>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map(msg => (
            <div
              key={msg.id}
              data-testid={msg.role === 'assistant' ? 'ask-assistant-message' : 'ask-user-message'}
              className={cn(
                'max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed sm:max-w-[78%]',
                msg.role === 'user'
                  ? 'ml-auto border border-kb-warning bg-kb-surface text-kb-fg'
                  : 'border border-kb-border bg-kb-elevated text-kb-fg'
              )}
            >
              <p className="whitespace-pre-wrap break-words">{msg.text}</p>
              {msg.role === 'assistant' ? (
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] font-medium text-kb-fg-muted">
                  {msg.responseStyle ? (
                    <span className="rounded bg-kb-surface px-1.5 py-0.5">
                      {STYLE_LABELS[msg.responseStyle] ?? msg.responseStyle}
                    </span>
                  ) : null}
                  {msg.isHypothetical ? (
                    <span className="rounded bg-kb-warning-bg px-1.5 py-0.5 font-semibold text-kb-warning">
                      Hypothetical
                    </span>
                  ) : null}
                  {msg.intent ? <span>{msg.intent.replace(/_/g, ' ')}</span> : null}
                  {typeof msg.snapshotSeq === 'number' ? <span>seq #{msg.snapshotSeq}</span> : null}
                  {msg.source === 'ai_grounded' ? (
                    <span className="text-kb-success">AI Grounded</span>
                  ) : msg.source === 'deterministic_fallback' ? (
                    <span>Verified Fallback</span>
                  ) : (
                    <span>Verified Stats</span>
                  )}
                </div>
              ) : null}
            </div>
          ))
        )}

        {sending ? (
          <div className="flex w-fit items-center gap-2 rounded-2xl border border-kb-border bg-kb-elevated px-4 py-2.5 text-xs font-medium text-kb-fg-muted">
            <span className="h-2 w-2 animate-pulse rounded-full bg-kb-primary" />
            Checking live match stats…
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {/* Follow-up chips */}
      {isAuthenticated && latestFollowUps.length > 0 && !sending ? (
        <div className="mb-3 flex flex-wrap gap-1.5 border-t border-kb-border pt-3">
          {latestFollowUps.slice(0, 3).map(fu => (
            <button
              key={fu}
              type="button"
              onClick={() => void submitQuestion(fu)}
              className="min-h-[44px] cursor-pointer rounded-full border border-kb-border bg-kb-elevated/70 px-3 py-2 text-[11px] font-medium text-kb-fg-secondary hover:border-kb-primary hover:text-kb-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
            >
              {fu}
            </button>
          ))}
        </div>
      ) : null}

      {/* Input form */}
      {isAuthenticated ? (
        <form onSubmit={handleSubmit} className="space-y-2 border-t border-kb-border pt-3">
          {error ? (
            <p role="alert" className="text-xs font-medium text-kb-danger">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2">
            <input
              type="text"
              value={question}
              onChange={e => setQuestion(e.target.value)}
              maxLength={600}
              aria-label="Ask a question about this match"
              placeholder="Ask in English, Hinglish, ya हिंदी में पूछें…"
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border-kb-border-strong bg-kb-input text-sm text-kb-fg placeholder:text-kb-fg-muted focus:border-kb-primary focus:ring-kb-primary"
            />
            <Button
              type="submit"
              size="sm"
              aria-label="Send question"
              disabled={sending || !question.trim()}
              className="shrink-0"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Ask</span>
            </Button>
          </div>
        </form>
      ) : (
        <p className="border-t border-kb-border pt-3 text-sm text-kb-fg-muted">
          <Link href="/login" className="font-semibold text-kb-primary hover:underline">
            Sign in
          </Link>{' '}
          to ask questions in English, Romanized Hindi, or हिंदी and keep your conversation history.
        </p>
      )}
    </section>
  );
}
