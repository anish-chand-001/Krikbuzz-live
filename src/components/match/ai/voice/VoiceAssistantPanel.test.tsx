import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EnableVoiceModal } from './EnableVoiceModal';
import { VoiceAssistantPanel } from './VoiceAssistantPanel';

describe('EnableVoiceModal & VoiceAssistantPanel SSR rendering', () => {
  it('renders Enable Voice modal copy, privacy note, and both actions', () => {
    const html = renderToStaticMarkup(
      <EnableVoiceModal open requesting={false} onContinue={() => {}} onDismiss={() => {}} />
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Enable Voice');
    expect(html).toContain(
      'Allow microphone access to ask questions about the live match using your voice.'
    );
    expect(html).toContain('Your microphone is used only when you start recording.');
    expect(html).toContain('Continue');
    expect(html).toContain('Not now');
  });

  it('renders nothing when EnableVoiceModal is closed', () => {
    const html = renderToStaticMarkup(
      <EnableVoiceModal open={false} requesting={false} onContinue={() => {}} onDismiss={() => {}} />
    );
    expect(html).toBe('');
  });

  it('renders VoiceAssistantPanel sign-in prompt when unauthenticated', () => {
    const html = renderToStaticMarkup(
      <VoiceAssistantPanel matchId="demo" isAuthenticated={false} />
    );
    expect(html).toContain('AI Voice Assistant');
    expect(html).toContain('Sign in');
    expect(html).not.toContain('enable-voice-modal');
  });

  it('renders Tap to Speak, language selector, and text fallback when authenticated', () => {
    const html = renderToStaticMarkup(
      <VoiceAssistantPanel matchId="demo" isAuthenticated />
    );
    expect(html).toContain('Tap to Speak');
    expect(html).toContain('Auto detect');
    expect(html).toContain('हिंदी (Hindi)');
    expect(html).toContain('Hinglish');
    expect(html).toContain('Prefer typing?');
    expect(html).toContain('Max 30 seconds');
  });
});
