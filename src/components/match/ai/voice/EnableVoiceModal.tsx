'use client';

import { useEffect, useRef } from 'react';
import { Mic, X } from 'lucide-react';
import { Button } from '@/components/ui/States';

interface EnableVoiceModalProps {
  open: boolean;
  requesting: boolean;
  onContinue: () => void;
  onDismiss: () => void;
}

/**
 * Small centered pre-permission modal displayed before calling
 * `navigator.mediaDevices.getUserMedia({ audio: true })`.
 * Matches Krikbuzz Live design tokens with proper focus management & Escape close.
 */
export function EnableVoiceModal({
  open,
  requesting,
  onContinue,
  onDismiss,
}: EnableVoiceModalProps) {
  const continueRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const focusTimer = setTimeout(() => continueRef.current?.focus(), 20);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !requesting) {
        event.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [open, requesting, onDismiss]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px] motion-safe:animate-[kb-rise_150ms_ease-out]"
      role="presentation"
      onClick={event => {
        if (event.target === event.currentTarget && !requesting) onDismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="enable-voice-title"
        aria-describedby="enable-voice-desc"
        data-testid="enable-voice-modal"
        className="relative w-full max-w-[380px] rounded-2xl border border-kb-border bg-kb-surface p-5 shadow-lg sm:p-6"
      >
        <button
          type="button"
          onClick={onDismiss}
          disabled={requesting}
          aria-label="Close Enable Voice dialog"
          className="absolute right-3 top-3 inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-kb-fg-muted transition-colors hover:bg-kb-elevated hover:text-kb-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kb-ring disabled:opacity-50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex flex-col items-center text-center">
          <span className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full border border-kb-border-accent bg-kb-live-bg text-kb-primary">
            <Mic className="h-6 w-6" aria-hidden="true" />
          </span>

          <h3 id="enable-voice-title" className="text-lg font-bold tracking-tight text-kb-fg">
            Enable Voice
          </h3>

          <p id="enable-voice-desc" className="mt-2 text-sm leading-relaxed text-kb-fg-secondary">
            Allow microphone access to ask questions about the live match using your voice. Your speech will be transcribed so Krikbuzz can provide an answer.
          </p>

          <p className="mt-2.5 text-xs text-kb-fg-muted">
            Your microphone is used only when you start recording.
          </p>

          <div className="mt-5 flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-center">
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={onDismiss}
              disabled={requesting}
              className="w-full sm:flex-1"
              data-testid="enable-voice-not-now"
            >
              Not now
            </Button>
            <Button
              ref={continueRef}
              type="button"
              size="md"
              onClick={onContinue}
              loading={requesting}
              loadingText="Requesting…"
              className="w-full sm:flex-1"
              data-testid="enable-voice-continue"
            >
              Continue
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
