'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ChevronDown,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Send,
  Settings2,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/States';
import { cn } from '@/lib/utils/cn';
import { EnableVoiceModal } from './EnableVoiceModal';
import {
  checkMicCapability,
  classifyMicError,
  detectBrowserPlatform,
  fileExtensionForMime,
  getMicSettingsInstructions,
  pickSupportedAudioMime,
  queryMicPermissionState,
  type MicBrowserPlatform,
  type MicPermissionState,
} from './voice-media';

type LanguagePreference = 'auto' | 'english' | 'romanized_hindi' | 'hinglish' | 'devanagari_hindi';

type VoiceUiPhase =
  | 'idle'
  | 'recording'
  | 'uploading'
  | 'transcribing'
  | 'thinking'
  | 'synthesizing'
  | 'completed'
  | 'partial_text_only'
  | 'error';

interface VoiceInteractionItem {
  id: string;
  matchId: string;
  conversationId: string | null;
  status: string;
  inputSource: string;
  transcript: string | null;
  detectedLanguageCode: string | null;
  answer: string | null;
  responseStyle: string | null;
  intent: string | null;
  snapshotSeq: number | null;
  sttStatus: string;
  sttLatencyMs: number | null;
  ttsStatus: string;
  ttsLatencyMs: number | null;
  audioUrl: string | null;
  textFallback: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

const MAX_RECORD_SECONDS = 30;
const PERMISSION_DISMISSED_KEY = 'krikbuzz-voice-prompt-dismissed';

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function VoiceAssistantPanel({
  matchId,
  isAuthenticated,
}: {
  matchId: string;
  isAuthenticated: boolean;
}) {
  const [phase, setPhase] = useState<VoiceUiPhase>('idle');
  const [permissionState, setPermissionState] = useState<MicPermissionState>('unknown');
  const [showEnableModal, setShowEnableModal] = useState(false);
  const [showSettingsGuide, setShowSettingsGuide] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [platform, setPlatform] = useState<MicBrowserPlatform>('other');

  const [preferredLanguage, setPreferredLanguage] = useState<LanguagePreference>('auto');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [current, setCurrent] = useState<VoiceInteractionItem | null>(null);
  const [liveTranscript, setLiveTranscript] = useState<string | null>(null);
  const [liveAnswer, setLiveAnswer] = useState<string | null>(null);
  const [history, setHistory] = useState<VoiceInteractionItem[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);

  const [editedTranscript, setEditedTranscript] = useState('');
  const [editingTranscript, setEditingTranscript] = useState(false);
  const [textFallbackInput, setTextFallbackInput] = useState('');
  const [retryingTts, setRetryingTts] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordStartedAtRef = useRef<number>(0);
  const cancelledRef = useRef(false);
  const unmountedRef = useRef(false);
  const inFlightRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textFallbackRef = useRef<HTMLInputElement | null>(null);

  const stopTracks = useCallback((stream?: MediaStream | null) => {
    const target = stream ?? streamRef.current;
    target?.getTracks().forEach(t => {
      try {
        t.stop();
      } catch {
        // Ignore already-stopped track errors
      }
    });
    if (!stream || stream === streamRef.current) {
      streamRef.current = null;
    }
  }, []);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setIsPlaying(false);
    setIsPaused(false);
  }, []);

  const loadHistory = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/voice?limit=15`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok || unmountedRef.current) return;
      const data = await res.json();
      const rows = Array.isArray(data.interactions) ? (data.interactions as VoiceInteractionItem[]) : [];
      setHistory(rows);
      if (rows[0]) {
        setCurrent(prev => prev ?? rows[0]);
        setConversationId(prev => prev ?? rows[0].conversationId);
        setEditedTranscript(prev => prev || rows[0].transcript || '');
      }
    } catch {
      // Non-fatal on initial history fetch
    }
  }, [matchId, isAuthenticated]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Read-only capability & permission inspection on mount (NEVER calls getUserMedia automatically).
  useEffect(() => {
    unmountedRef.current = false;
    setPlatform(detectBrowserPlatform());

    const cap = checkMicCapability();
    if (!cap.supported) {
      setPermissionState('unsupported');
      setPermissionMessage(cap.message);
      setShowEnableModal(false);
      return;
    }

    let permissionStatus: PermissionStatus | null = null;
    let active = true;

    const handleStatusChange = () => {
      if (!active || !permissionStatus) return;
      if (permissionStatus.state === 'granted') {
        setPermissionState('granted');
        setPermissionMessage(null);
        setShowSettingsGuide(false);
        setShowEnableModal(false);
      } else if (permissionStatus.state === 'denied') {
        setPermissionState('denied');
        setPermissionMessage(
          "Microphone access is blocked. Enable it in your browser's site settings to use voice."
        );
        setShowSettingsGuide(true);
        setShowEnableModal(false);
      } else {
        setPermissionState('prompt');
      }
    };

    void queryMicPermissionState().then(({ state, status }) => {
      if (!active) return;
      permissionStatus = status;
      if (status) {
        status.addEventListener?.('change', handleStatusChange);
      }
      setPermissionState(state);

      if (!isAuthenticated) return;

      if (state === 'denied') {
        setPermissionMessage(
          "Microphone access is blocked. Enable it in your browser's site settings to use voice."
        );
        setShowSettingsGuide(true);
      } else if (state === 'prompt' || state === 'unknown') {
        let dismissedThisSession = false;
        try {
          dismissedThisSession = sessionStorage.getItem(PERMISSION_DISMISSED_KEY) === '1';
        } catch {
          dismissedThisSession = false;
        }
        if (!dismissedThisSession) {
          setShowEnableModal(true);
        }
      }
    });

    return () => {
      active = false;
      unmountedRef.current = true;
      permissionStatus?.removeEventListener?.('change', handleStatusChange);
      stopTimer();
      cancelledRef.current = true;
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        try {
          recorderRef.current.stop();
        } catch {
          // Ignore recorder stop errors on unmount
        }
      }
      recorderRef.current = null;
      stopTracks();
      abortRef.current?.abort();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [isAuthenticated, stopTimer, stopTracks]);

  const uploadAudioBlob = useCallback(
    async (blob: Blob, durationMs: number) => {
      if (cancelledRef.current || unmountedRef.current) return;
      if (inFlightRef.current) return;

      if (blob.size < 32 || durationMs < 350) {
        setPhase('error');
        setError('Recording was empty or too short. Please speak for at least 1 second.');
        return;
      }

      inFlightRef.current = true;
      setPhase('uploading');
      setError(null);
      setLiveTranscript(null);
      setLiveAnswer(null);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const ext = fileExtensionForMime(blob.type);
        const form = new FormData();
        form.append('audio', blob, `question.${ext}`);
        form.append('preferredLanguage', preferredLanguage);
        form.append('durationMs', String(Math.round(durationMs)));
        form.append(
          'idempotencyKey',
          `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        );
        if (conversationId) form.append('conversationId', conversationId);

        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/voice`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/x-ndjson, application/json' },
          body: form,
          signal: controller.signal,
        });

        const ct = (res.headers.get('content-type') ?? '').toLowerCase();
        if (ct.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let finalItem: VoiceInteractionItem | null = null;

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';

            for (const line of lines) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              let evt: Record<string, unknown>;
              try {
                evt = JSON.parse(trimmed);
              } catch {
                continue;
              }
              if (evt.type === 'stage') {
                if (evt.stage === 'transcribing') {
                  setPhase('transcribing');
                } else if (evt.stage === 'thinking') {
                  setPhase('thinking');
                  if (typeof evt.transcript === 'string') {
                    setLiveTranscript(evt.transcript);
                    setEditedTranscript(evt.transcript);
                  }
                } else if (evt.stage === 'synthesizing') {
                  setPhase('synthesizing');
                  if (typeof evt.answer === 'string') setLiveAnswer(evt.answer);
                }
              } else if (evt.type === 'done' && evt.interaction) {
                finalItem = evt.interaction as VoiceInteractionItem;
              } else if (evt.type === 'error') {
                throw new Error(
                  typeof evt.message === 'string'
                    ? evt.message
                    : 'Unable to process your voice question.'
                );
              }
            }
          }

          if (!finalItem) {
            throw new Error('Voice stream ended unexpectedly. Please retry.');
          }
          if (!unmountedRef.current) {
            setCurrent(finalItem);
            setEditedTranscript(finalItem.transcript ?? '');
            setLiveTranscript(null);
            setLiveAnswer(null);
            setEditingTranscript(false);
            if (finalItem.conversationId) setConversationId(finalItem.conversationId);
            setHistory(prev => [finalItem!, ...prev.filter(x => x.id !== finalItem!.id)].slice(0, 15));
            setPhase(finalItem.audioUrl ? 'completed' : 'partial_text_only');
          }
          return;
        }

        // Standard JSON fallback
        setPhase('transcribing');
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(body?.error?.message || `Voice request failed (${res.status}).`);
        }

        const item = body as VoiceInteractionItem;
        if (!unmountedRef.current) {
          setCurrent(item);
          setEditedTranscript(item.transcript ?? '');
          setLiveTranscript(null);
          setLiveAnswer(null);
          setEditingTranscript(false);
          if (item.conversationId) setConversationId(item.conversationId);
          setHistory(prev => [item, ...prev.filter(x => x.id !== item.id)].slice(0, 15));
          setPhase(item.audioUrl ? 'completed' : 'partial_text_only');
        }
      } catch (err) {
        if (controller.signal.aborted || unmountedRef.current) {
          if (!unmountedRef.current) setPhase('idle');
          return;
        }
        setPhase('error');
        setError(err instanceof Error ? err.message : 'Unable to process your voice question.');
      } finally {
        abortRef.current = null;
        inFlightRef.current = false;
      }
    },
    [conversationId, matchId, preferredLanguage]
  );

  /**
   * Request real browser microphone permission strictly from a user gesture.
   * Immediately stops the acquired test stream tracks until the user starts recording.
   */
  const requestMicPermission = useCallback(async (): Promise<boolean> => {
    const cap = checkMicCapability();
    if (!cap.supported) {
      setPermissionState('unsupported');
      setPermissionMessage(cap.message);
      setShowEnableModal(false);
      return false;
    }

    setPermissionState('requesting');
    setError(null);
    setPermissionMessage(null);

    try {
      const testStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stopTracks(testStream);
      if (unmountedRef.current) return false;
      setPermissionState('granted');
      setShowEnableModal(false);
      setShowSettingsGuide(false);
      setPermissionMessage(null);
      try {
        sessionStorage.removeItem(PERMISSION_DISMISSED_KEY);
      } catch {
        // Ignore storage errors
      }
      return true;
    } catch (err) {
      if (unmountedRef.current) return false;
      const info = classifyMicError(err);
      setPermissionState(info.nextState);
      setPermissionMessage(info.message);
      setShowSettingsGuide(info.showSettingsGuide);
      setShowEnableModal(false);
      return false;
    }
  }, [stopTracks]);

  const handleEnableContinue = () => {
    void requestMicPermission();
  };

  const handleEnableDismiss = () => {
    setShowEnableModal(false);
    try {
      sessionStorage.setItem(PERMISSION_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  const startRecording = async () => {
    if (!isAuthenticated || inFlightRef.current || phase === 'recording') return;
    if (recorderRef.current && recorderRef.current.state === 'recording') return;

    const cap = checkMicCapability();
    if (!cap.supported) {
      setPermissionState('unsupported');
      setPermissionMessage(cap.message);
      return;
    }

    // If permission has not been granted yet, show the Enable Voice modal first.
    if (permissionState === 'unknown' || permissionState === 'prompt') {
      setShowEnableModal(true);
      return;
    }
    if (permissionState === 'denied') {
      setShowSettingsGuide(true);
      setPermissionMessage(
        "Microphone access is blocked. Enable it in your browser's site settings to use voice."
      );
      return;
    }

    stopPlayback();
    setError(null);
    setPermissionMessage(null);
    cancelledRef.current = false;

    let acquiredStream: MediaStream | null = null;
    try {
      acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current || cancelledRef.current) {
        stopTracks(acquiredStream);
        return;
      }

      setPermissionState('granted');
      streamRef.current = acquiredStream;

      const mimeType = pickSupportedAudioMime();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(acquiredStream, { mimeType })
          : new MediaRecorder(acquiredStream);
      } catch {
        recorder = new MediaRecorder(acquiredStream);
      }

      recorderRef.current = recorder;
      chunksRef.current = [];
      recordStartedAtRef.current = Date.now();
      setRecordSeconds(0);

      recorder.ondataavailable = evt => {
        if (evt.data && evt.data.size > 0) chunksRef.current.push(evt.data);
      };

      recorder.onerror = () => {
        stopTimer();
        stopTracks();
        recorderRef.current = null;
        chunksRef.current = [];
        if (!unmountedRef.current) {
          setPhase('error');
          setError('Recording encountered a browser error. Please retry or use text input below.');
        }
      };

      recorder.onstop = () => {
        stopTimer();
        stopTracks();
        const activeMime = recorder.mimeType || mimeType || 'audio/webm';
        recorderRef.current = null;
        const durationMs = Date.now() - recordStartedAtRef.current;
        if (cancelledRef.current || unmountedRef.current) {
          chunksRef.current = [];
          if (!unmountedRef.current) setPhase('idle');
          return;
        }
        const blob = new Blob(chunksRef.current, { type: activeMime });
        chunksRef.current = [];
        void uploadAudioBlob(blob, durationMs);
      };

      recorder.start(250);
      setPhase('recording');
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartedAtRef.current) / 1000);
        setRecordSeconds(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS && recorder.state === 'recording') {
          recorder.stop();
        }
      }, 250);
    } catch (err) {
      stopTracks(acquiredStream);
      if (unmountedRef.current) return;
      const info = classifyMicError(err);
      setPermissionState(info.nextState);
      setPermissionMessage(info.message);
      setShowSettingsGuide(info.showSettingsGuide);
      setPhase('idle');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;
    abortRef.current?.abort();
    stopTimer();
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    } else {
      stopTracks();
      setPhase('idle');
    }
    setLiveTranscript(null);
    setLiveAnswer(null);
    setRecordSeconds(0);
  };

  const submitTranscriptText = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !isAuthenticated || inFlightRef.current) return;
    inFlightRef.current = true;
    stopPlayback();
    setPhase('thinking');
    setError(null);
    setLiveTranscript(trimmed);
    setLiveAnswer(null);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/voice/transcript`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          transcript: trimmed,
          preferredLanguage,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || `Request failed (${res.status}).`);
      }
      const item = body as VoiceInteractionItem;
      if (!unmountedRef.current) {
        setCurrent(item);
        setEditedTranscript(item.transcript ?? trimmed);
        setLiveTranscript(null);
        setLiveAnswer(null);
        setEditingTranscript(false);
        setTextFallbackInput('');
        if (item.conversationId) setConversationId(item.conversationId);
        setHistory(prev => [item, ...prev.filter(x => x.id !== item.id)].slice(0, 15));
        setPhase(item.audioUrl ? 'completed' : 'partial_text_only');
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setPhase('error');
        setError(err instanceof Error ? err.message : 'Unable to answer your question.');
      }
    } finally {
      inFlightRef.current = false;
    }
  };

  const handleRetryTts = async (item: VoiceInteractionItem) => {
    if (retryingTts) return;
    setRetryingTts(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/matches/${encodeURIComponent(matchId)}/voice/${encodeURIComponent(item.id)}/retry-tts`,
        { method: 'POST', credentials: 'same-origin' }
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || 'Speech synthesis is still unavailable.');
      }
      const updated = body as VoiceInteractionItem;
      if (!unmountedRef.current) {
        setCurrent(updated);
        setHistory(prev => prev.map(x => (x.id === updated.id ? updated : x)));
        setPhase(updated.audioUrl ? 'completed' : 'partial_text_only');
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setError(err instanceof Error ? err.message : 'Speech synthesis unavailable.');
      }
    } finally {
      if (!unmountedRef.current) setRetryingTts(false);
    }
  };

  const playAudio = (url: string) => {
    if (audioRef.current && audioRef.current.dataset.src === url && isPaused) {
      void audioRef.current.play();
      setIsPlaying(true);
      setIsPaused(false);
      return;
    }
    stopPlayback();
    const audio = new Audio(url);
    audio.dataset.src = url;
    audioRef.current = audio;
    audio.onended = () => {
      setIsPlaying(false);
      setIsPaused(false);
    };
    audio.onerror = () => {
      setIsPlaying(false);
      setIsPaused(false);
      setError('Audio playback failed. Use Retry Audio or read the text answer.');
    };
    setIsPlaying(true);
    setIsPaused(false);
    void audio.play().catch(() => {
      setIsPlaying(false);
      setIsPaused(false);
      setError('Browser blocked autoplay. Press Play again to listen.');
    });
  };

  const pauseAudio = () => {
    if (audioRef.current && isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      setIsPaused(true);
    }
  };

  const handleFallbackSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitTranscriptText(textFallbackInput);
  };

  const focusTextFallback = () => {
    textFallbackRef.current?.focus();
    textFallbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  const isBusy =
    phase === 'uploading' ||
    phase === 'transcribing' ||
    phase === 'thinking' ||
    phase === 'synthesizing';

  const statusLabel =
    phase === 'uploading'
      ? 'Uploading your recording…'
      : phase === 'transcribing'
        ? 'Transcribing your question...'
        : phase === 'thinking'
          ? 'Preparing your match answer...'
          : phase === 'synthesizing'
            ? 'Preparing voice response...'
            : '';

  const guide = getMicSettingsInstructions(platform);

  return (
    <section
      aria-labelledby="voice-assistant-heading"
      className="space-y-4 rounded-2xl border border-kb-border bg-kb-surface p-4 sm:p-5"
    >
      <EnableVoiceModal
        open={showEnableModal}
        requesting={permissionState === 'requesting'}
        onContinue={handleEnableContinue}
        onDismiss={handleEnableDismiss}
      />

      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-kb-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Volume2 className="h-5 w-5 shrink-0 text-kb-primary" aria-hidden="true" />
            <h2 id="voice-assistant-heading" className="text-2xl font-bold tracking-tight text-kb-fg">
              AI Voice Assistant
            </h2>
          </div>
          <p className="mt-1 text-xs text-kb-fg-muted">
            Speak in English, Hindi, or Hinglish — powered by Gnani Prisma STT, Ask the Match grounding, and Timbre TTS.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="voice-language-select">
            Preferred voice language
          </label>
          <select
            id="voice-language-select"
            value={preferredLanguage}
            onChange={e => setPreferredLanguage(e.target.value as LanguagePreference)}
            className="min-h-[44px] rounded-lg border border-kb-border-strong bg-kb-input py-1 pl-2.5 pr-7 text-xs font-medium text-kb-fg focus:border-kb-primary focus:ring-kb-primary"
          >
            <option value="auto">Auto detect</option>
            <option value="english">English</option>
            <option value="devanagari_hindi">हिंदी (Hindi)</option>
            <option value="hinglish">Hinglish</option>
            <option value="romanized_hindi">Roman Hindi</option>
          </select>
        </div>
      </div>

      {!isAuthenticated ? (
        <div className="rounded-xl border border-kb-border bg-kb-elevated p-4 text-sm text-kb-fg-secondary">
          <Link href="/login" className="font-semibold text-kb-primary hover:underline">
            Sign in
          </Link>{' '}
          to ask spoken questions about this live match and listen to grounded voice replies.
        </div>
      ) : (
        <>
          {/* Live recording & permission state card — zero fake waveforms */}
          <div className="flex flex-col items-center gap-3 rounded-xl border border-kb-border bg-kb-elevated/60 p-5 text-center">
            {phase === 'recording' ? (
              <>
                <div className="inline-flex items-center gap-2 rounded-full border border-kb-live-border bg-kb-live-bg px-3 py-1 text-xs font-semibold text-kb-live-ink">
                  <span
                    className="h-2.5 w-2.5 rounded-full bg-kb-live motion-safe:animate-pulse"
                    aria-hidden="true"
                  />
                  Recording ·{' '}
                  <span className="font-mono tabular-nums">{formatTimer(recordSeconds)}</span> /{' '}
                  {formatTimer(MAX_RECORD_SECONDS)}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <Button
                    type="button"
                    size="lg"
                    onClick={stopRecording}
                    data-testid="voice-stop-btn"
                  >
                    <Square className="h-4 w-4" aria-hidden="true" />
                    Stop &amp; Ask
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    onClick={cancelRecording}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    Cancel
                  </Button>
                </div>
              </>
            ) : isBusy ? (
              <div className="space-y-2.5 py-2" role="status" aria-live="polite" data-testid="voice-stage-status">
                <p className="text-sm font-semibold text-kb-fg">{statusLabel}</p>
                {liveTranscript ? (
                  <p className="mx-auto max-w-md rounded-lg border border-kb-border bg-kb-surface px-3 py-1.5 text-xs text-kb-fg-secondary">
                    “{liveTranscript}”
                  </p>
                ) : null}
                {liveAnswer ? (
                  <p className="mx-auto max-w-md text-xs text-kb-fg-muted">{liveAnswer}</p>
                ) : null}
                <Button type="button" variant="secondary" size="sm" onClick={cancelRecording}>
                  <X className="h-4 w-4" aria-hidden="true" />
                  Cancel
                </Button>
              </div>
            ) : permissionState === 'denied' ? (
              <div className="w-full max-w-md space-y-3" data-testid="voice-denied-panel">
                <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-kb-warning-border bg-kb-warning-bg text-kb-warning">
                  <Mic className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="text-sm font-semibold text-kb-fg">
                  Microphone access is blocked. Enable it in your browser&apos;s site settings to use voice.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void requestMicPermission()}
                    data-testid="voice-try-again-btn"
                  >
                    Try again
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowSettingsGuide(v => !v)}
                    data-testid="voice-settings-guide-btn"
                  >
                    <Settings2 className="h-4 w-4" aria-hidden="true" />
                    Site settings help
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 transition-transform',
                        showSettingsGuide && 'rotate-180'
                      )}
                      aria-hidden="true"
                    />
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={focusTextFallback}
                  >
                    Use text instead
                  </Button>
                </div>

                {showSettingsGuide ? (
                  <div className="rounded-xl border border-kb-border bg-kb-surface p-3.5 text-left text-xs text-kb-fg-secondary">
                    <p className="font-semibold text-kb-fg">{guide.label}</p>
                    <ol className="mt-2 list-decimal space-y-1 pl-4">
                      {guide.steps.map(step => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    <p className="mt-2 text-[11px] text-kb-fg-muted">
                      Browsers prevent websites from automatically re-enabling a blocked microphone. After allowing access above, press Try again or reload.
                    </p>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <Button
                  type="button"
                  size="lg"
                  disabled={permissionState === 'unsupported' || permissionState === 'requesting'}
                  onClick={() => void startRecording()}
                  data-testid="voice-record-btn"
                  className="min-w-[200px]"
                >
                  <Mic className="h-5 w-5" aria-hidden="true" />
                  {permissionState === 'unsupported'
                    ? 'Microphone unavailable'
                    : permissionState === 'requesting'
                      ? 'Requesting access…'
                      : 'Tap to Speak'}
                </Button>
                <p className="text-xs text-kb-fg-muted" data-testid="voice-permission-status">
                  {permissionState === 'granted'
                    ? `Microphone ready · Max ${MAX_RECORD_SECONDS} seconds`
                    : permissionState === 'unsupported'
                      ? permissionMessage || 'Voice capture is unavailable in this browser.'
                      : `Max ${MAX_RECORD_SECONDS} seconds · WAV, WebM, OGG, MP3, or M4A`}
                </p>
                {permissionState !== 'granted' &&
                permissionState !== 'unsupported' &&
                permissionMessage ? (
                  <p className="max-w-md text-xs font-medium text-kb-warning" role="status">
                    {permissionMessage}
                  </p>
                ) : null}
              </>
            )}
          </div>

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-kb-danger-border bg-kb-danger-bg px-3.5 py-2.5 text-xs font-medium text-kb-danger"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          {/* Active voice response */}
          {current ? (
            <article
              data-testid="voice-response-card"
              className="space-y-3 rounded-xl border border-kb-border bg-kb-elevated/40 p-4"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-kb-fg-muted">
                    Transcript{' '}
                    {current.detectedLanguageCode ? `· ${current.detectedLanguageCode}` : ''}
                  </span>
                  {!editingTranscript ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditedTranscript(current.transcript ?? '');
                        setEditingTranscript(true);
                      }}
                      className="min-h-[36px] cursor-pointer text-xs font-semibold text-kb-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring"
                    >
                      Edit transcript
                    </button>
                  ) : null}
                </div>

                {editingTranscript ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={editedTranscript}
                      onChange={e => setEditedTranscript(e.target.value)}
                      maxLength={600}
                      aria-label="Edit transcript"
                      className="kb-input"
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={!editedTranscript.trim() || isBusy}
                        onClick={() => void submitTranscriptText(editedTranscript)}
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        Ask with edited text
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEditingTranscript(false)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm font-medium text-kb-fg" data-testid="voice-transcript-text">
                    {current.transcript || '—'}
                  </p>
                )}
              </div>

              {current.answer ? (
                <div className="space-y-2 border-t border-kb-border pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-kb-fg-muted">
                      Grounded Answer{' '}
                      {typeof current.snapshotSeq === 'number'
                        ? `· seq #${current.snapshotSeq}`
                        : ''}
                    </span>
                    <span className="rounded bg-kb-surface px-2 py-0.5 text-[10px] font-semibold text-kb-fg-muted">
                      {current.ttsStatus === 'completed' && current.audioUrl
                        ? 'Audio Ready'
                        : 'Text Fallback'}
                    </span>
                  </div>
                  <p
                    className="whitespace-pre-wrap text-sm leading-relaxed text-kb-fg"
                    data-testid="voice-answer-text"
                  >
                    {current.answer}
                  </p>

                  {/* Playback controls */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {current.audioUrl ? (
                      <>
                        {isPlaying ? (
                          <Button type="button" size="sm" variant="secondary" onClick={pauseAudio}>
                            <Pause className="h-4 w-4" aria-hidden="true" />
                            Pause
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => playAudio(current.audioUrl!)}
                            data-testid="voice-play-btn"
                          >
                            <Play className="h-4 w-4" aria-hidden="true" />
                            {isPaused ? 'Resume' : 'Play Answer'}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            stopPlayback();
                            playAudio(current.audioUrl!);
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          Replay
                        </Button>
                        {isPlaying || isPaused ? (
                          <Button type="button" size="sm" variant="secondary" onClick={stopPlayback}>
                            <Square className="h-3.5 w-3.5" aria-hidden="true" />
                            Stop
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={retryingTts}
                        onClick={() => void handleRetryTts(current)}
                        data-testid="voice-retry-tts-btn"
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        {retryingTts ? 'Generating audio…' : 'Retry Audio'}
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}
            </article>
          ) : null}

          {/* Text fallback (always available for accessibility & mic-denied browsers) */}
          <form onSubmit={handleFallbackSubmit} className="space-y-2 border-t border-kb-border pt-3">
            <label
              htmlFor="voice-text-fallback"
              className="block text-xs font-medium text-kb-fg-muted"
            >
              Prefer typing? Ask about the match and hear the spoken answer:
            </label>
            <div className="flex gap-2">
              <input
                ref={textFallbackRef}
                id="voice-text-fallback"
                type="text"
                value={textFallbackInput}
                onChange={e => setTextFallbackInput(e.target.value)}
                maxLength={600}
                placeholder="Type in English, Hinglish, or हिंदी…"
                className="kb-input min-w-0 flex-1"
              />
              <Button
                type="submit"
                size="md"
                disabled={isBusy || !textFallbackInput.trim()}
                aria-label="Send text fallback"
                className="shrink-0"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Speak</span>
              </Button>
            </div>
          </form>

          {/* Persisted history */}
          {history.length > 1 ? (
            <details className="border-t border-kb-border pt-3">
              <summary className="w-fit cursor-pointer text-xs font-semibold text-kb-fg-muted hover:text-kb-primary">
                Recent voice interactions ({history.length})
              </summary>
              <ul className="mt-2 space-y-2">
                {history.slice(1).map(item => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-kb-border bg-kb-elevated/40 px-3 py-2 text-xs"
                  >
                    <p className="font-semibold text-kb-fg">
                      {item.transcript || 'Audio question'}
                    </p>
                    {item.answer ? (
                      <p className="mt-0.5 text-kb-fg-secondary">{item.answer}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
