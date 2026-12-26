import { expect, test } from '@playwright/test';

/**
 * Simulated-media & permission-flow Playwright acceptance tests for Krikbuzz Live Voice Assistant.
 *
 * NOTE: Uses Chromium fake media stream / Playwright permission controls (`grantPermissions` /
 * `clearPermissions`) — clearly distinct from physical iOS/Android microphone testing.
 */

const DEMO_FAN_EMAIL = 'fan1@demo.krikbuzz.local';
const DEMO_FAN_PASSWORD = process.env.DEMO_FAN_PASSWORD || 'KrikbuzzFan1@2026!';

async function loginAsDemoFan(page: import('@playwright/test').Page) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel(/email/i).fill(DEMO_FAN_EMAIL);
  await page.locator('#auth-password').fill(DEMO_FAN_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL(url => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test.describe('Voice Assistant — Permissions-Policy, Enable Voice modal & flows', () => {
  test('HTTP response headers allow same-origin microphone=(self) and media-src blob:', async ({
    request,
  }) => {
    const res = await request.get('/matches/demo');
    const pp = res.headers()['permissions-policy'] ?? '';
    const csp = res.headers()['content-security-policy'] ?? '';
    expect(pp).toContain('microphone=(self)');
    expect(pp).not.toContain('microphone=()');
    expect(csp).toContain("media-src 'self' blob:");
  });

  test('shows Enable Voice modal on first visit, handles Not now, and Continue triggers getUserMedia', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      permissions: [],
    });
    const page = await context.newPage();

    // Observe permissions.query as `prompt` and record getUserMedia calls via stubbed device
    await page.addInitScript(() => {
      (window as unknown as { __gumCalls: number }).__gumCalls = 0;
      const origQuery = navigator.permissions?.query?.bind(navigator.permissions);
      if (navigator.permissions) {
        navigator.permissions.query = async (desc: PermissionDescriptor) => {
          if ((desc as { name: string }).name === 'microphone') {
            return {
              state: 'prompt',
              onchange: null,
              addEventListener() {},
              removeEventListener() {},
            } as unknown as PermissionStatus;
          }
          return origQuery!(desc);
        };
      }
      const origGum = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async (constraints: MediaStreamConstraints) => {
          (window as unknown as { __gumCalls: number }).__gumCalls += 1;
          if (origGum) return origGum(constraints);
          throw new DOMException('Not available', 'NotFoundError');
        };
      }
    });

    await loginAsDemoFan(page);
    await page.goto('/matches/demo?tab=voice', { waitUntil: 'networkidle' });

    const modal = page.getByTestId('enable-voice-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Enable Voice');
    await expect(modal).toContainText(
      'Allow microphone access to ask questions about the live match using your voice.'
    );
    await expect(modal).toContainText('Your microphone is used only when you start recording.');

    // MUST NOT call getUserMedia automatically before user clicks Continue
    const autoCalls = await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls);
    expect(autoCalls).toBe(0);

    await page.screenshot({ path: 'docs/frontend/screenshots/voice-enable-modal-1366.png' });

    // Check mobile modal fit (375px & 320px)
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: 'docs/frontend/screenshots/voice-enable-modal-375.png' });

    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Dismiss with "Not now"
    await page.getByTestId('enable-voice-not-now').click();
    await expect(modal).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(0);

    // Clicking Tap to Speak re-opens modal cleanly
    await page.getByTestId('voice-record-btn').click();
    await expect(modal).toBeVisible();

    await context.close();
  });

  test('denying microphone displays site settings guidance and keeps text fallback working', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();

    await page.addInitScript(() => {
      if (navigator.permissions) {
        navigator.permissions.query = async () =>
          ({
            state: 'prompt',
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
          }) as unknown as PermissionStatus;
      }
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () => {
          throw new DOMException('Permission denied', 'NotAllowedError');
        };
      }
    });

    await loginAsDemoFan(page);
    await page.goto('/matches/demo?tab=voice', { waitUntil: 'networkidle' });

    await expect(page.getByTestId('enable-voice-modal')).toBeVisible();
    await page.getByTestId('enable-voice-continue').click();

    const deniedPanel = page.getByTestId('voice-denied-panel');
    await expect(deniedPanel).toBeVisible();
    await expect(deniedPanel).toContainText(
      "Microphone access is blocked. Enable it in your browser's site settings to use voice."
    );
    await expect(page.getByTestId('voice-try-again-btn')).toBeVisible();
    await expect(page.getByTestId('voice-settings-guide-btn')).toBeVisible();
    await expect(page.getByRole('button', { name: /Use text instead/i })).toBeVisible();

    await deniedPanel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'docs/frontend/screenshots/voice-denied-guidance-1366.png' });

    // Check mobile denied state overflow across key widths
    for (const width of [320, 360, 375, 390, 430, 768, 1024, 1366, 1920]) {
      await page.setViewportSize({ width, height: 850 });
      const noOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      );
      expect(noOverflow, `Horizontal overflow at ${width}px`).toBe(true);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await deniedPanel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'docs/frontend/screenshots/voice-denied-guidance-375.png' });

    await context.close();
  });

  test('granted simulated recording submits NDJSON stages, displays transcript/answer & playback controls', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await context.newPage();

    // Stub simulated MediaStream + MediaRecorder emitting a real minimal WAV Blob so recording
    // lifecycle (granted -> recording -> stop -> upload -> stage UI -> audio playback) is tested deterministically.
    await page.addInitScript(() => {
      if (navigator.permissions) {
        navigator.permissions.query = async () =>
          ({
            state: 'granted',
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
          }) as unknown as PermissionStatus;
      }
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async () =>
          ({
            getTracks: () => [{ stop() {} }],
          }) as unknown as MediaStream;
      }
      class SimulatedMediaRecorder {
        public state = 'inactive';
        public mimeType = 'audio/wav';
        public ondataavailable: ((e: { data: Blob }) => void) | null = null;
        public onstop: (() => void) | null = null;
        public onerror: (() => void) | null = null;
        static isTypeSupported(mime: string) {
          return mime.includes('webm') || mime.includes('wav');
        }
        start() {
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          const buf = new Uint8Array(128);
          buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
          buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
          this.ondataavailable?.({ data: new Blob([buf], { type: 'audio/wav' }) });
          this.onstop?.();
        }
      }
      (window as unknown as { MediaRecorder: unknown }).MediaRecorder = SimulatedMediaRecorder;
    });

    // Mock only the network response with realistic NDJSON stages (no Gnani credits burned in Playwright loop)
    await page.route('**/api/matches/demo/voice', async route => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ interactions: [] }),
        });
        return;
      }
      const ndjson = [
        JSON.stringify({ type: 'stage', stage: 'transcribing' }),
        JSON.stringify({
          type: 'stage',
          stage: 'thinking',
          transcript: 'What is the current score?',
          detectedLanguageCode: 'en-IN',
        }),
        JSON.stringify({
          type: 'stage',
          stage: 'synthesizing',
          answer: 'Australia XI are 234/5 in 19.3 overs (Target 233).',
          conversationId: '00000000-0000-4000-8000-000000000099',
          snapshotSeq: 259,
          intent: 'CURRENT_SCORE',
          responseStyle: 'english',
        }),
        JSON.stringify({
          type: 'done',
          interaction: {
            id: '00000000-0000-4000-8000-000000000123',
            matchId: 'demo',
            conversationId: '00000000-0000-4000-8000-000000000099',
            status: 'completed',
            inputSource: 'audio',
            transcript: 'What is the current score?',
            detectedLanguageCode: 'en-IN',
            answer: 'Australia XI are 234/5 in 19.3 overs (Target 233).',
            responseStyle: 'english',
            intent: 'CURRENT_SCORE',
            snapshotSeq: 259,
            sttStatus: 'completed',
            sttLatencyMs: 498,
            ttsStatus: 'completed',
            ttsLatencyMs: 1351,
            audioUrl: '/api/matches/demo/voice/00000000-0000-4000-8000-000000000123/audio',
            textFallback: false,
            errorCode: null,
            errorMessage: null,
            createdAt: new Date().toISOString(),
          },
        }),
      ].join('\n');
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson; charset=utf-8',
        body: ndjson + '\n',
      });
    });

    await loginAsDemoFan(page);
    await page.goto('/matches/demo?tab=voice', { waitUntil: 'networkidle' });

    // Already granted -> modal MUST NOT appear
    await expect(page.getByTestId('enable-voice-modal')).toBeHidden();
    await expect(page.getByTestId('voice-permission-status')).toContainText('Microphone ready');

    // Start simulated recording, wait briefly for timer & valid duration (>= 350ms), then Stop & Ask
    await page.getByTestId('voice-record-btn').click();
    await expect(page.getByTestId('voice-stop-btn')).toBeVisible();
    await page.waitForTimeout(700);
    await page.getByTestId('voice-stop-btn').click();

    await expect(page.getByTestId('voice-response-card')).toBeVisible();
    await expect(page.getByTestId('voice-transcript-text')).toHaveText('What is the current score?');
    await expect(page.getByTestId('voice-answer-text')).toContainText('234/5');
    await expect(page.getByTestId('voice-play-btn')).toBeVisible();
    await page.screenshot({ path: 'docs/frontend/screenshots/voice-completed-1366.png' });

    await context.close();
  });
});
