import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext } from '@playwright/test';

const BASE_URL = 'http://localhost:3000';
const SCREENSHOT_DIR = path.resolve('docs/frontend/screenshots');

async function signIn(context: BrowserContext, email: string, password: string) {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle' });
  await page.locator('#auth-email').fill(email);
  await page.locator('#auth-password').fill(password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'), { timeout: 15_000 });
  return page;
}

test.describe('Demo Session Management — RBAC, lifecycle, concurrency & responsive UI', () => {
  test('enforces unauthenticated 401 and fan 403 + hidden control', async ({ browser }) => {
    const guestCtx = await browser.newContext();
    const guestGet = await guestCtx.request.get(`${BASE_URL}/api/admin/demo-session`);
    expect(guestGet.status()).toBe(401);
    const guestPost = await guestCtx.request.post(`${BASE_URL}/api/admin/demo-session/start`, {
      headers: { Origin: BASE_URL },
      data: {},
    });
    expect(guestPost.status()).toBe(401);
    await guestCtx.close();

    const fanCtx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const fanPage = await signIn(fanCtx, 'fan1@demo.krikbuzz.local', 'KrikbuzzFan1@2026!');
    await fanPage.goto(`${BASE_URL}/matches`, { waitUntil: 'domcontentloaded' });
    await expect(fanPage.locator('[data-testid="demo-mode-trigger"]')).toHaveCount(0);

    const fanGet = await fanCtx.request.get(`${BASE_URL}/api/admin/demo-session`);
    expect(fanGet.status()).toBe(403);
    const fanPost = await fanCtx.request.post(`${BASE_URL}/api/admin/demo-session/start`, {
      headers: { Origin: BASE_URL },
      data: {},
    });
    expect(fanPost.status()).toBe(403);
    await fanCtx.close();
  });

  test('coordinator start, concurrent start dedup, Match Centre, restart, history, stop & 390px mobile', async ({
    browser,
  }) => {
    test.setTimeout(60_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const adminCtx1 = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    const adminPage1 = await signIn(adminCtx1, 'admin@demo.krikbuzz.local', 'KrikbuzzAdmin@2026!');
    await adminPage1.goto(`${BASE_URL}/matches`, { waitUntil: 'domcontentloaded' });

    // Ensure clean idle state before testing Start dialog
    const preStatusRes = await adminCtx1.request.get(`${BASE_URL}/api/admin/demo-session`);
    expect(preStatusRes.status()).toBe(200);
    const preStatus = (await preStatusRes.json()) as { active: { id: string } | null };
    if (preStatus.active) {
      await adminCtx1.request.post(`${BASE_URL}/api/admin/demo-session/stop`, {
        headers: { Origin: BASE_URL },
        data: { sessionId: preStatus.active.id },
      });
      await adminPage1.reload({ waitUntil: 'domcontentloaded' });
    }

    const trigger = adminPage1.locator('[data-testid="demo-mode-trigger"]');
    await expect(trigger).toBeVisible({ timeout: 10_000 });
    await adminPage1.screenshot({ path: path.join(SCREENSHOT_DIR, 'demo-mode-idle-1366.png') });

    // Open Start Demo Match dialog
    await trigger.click();
    await expect(adminPage1.getByRole('dialog')).toBeVisible();
    await expect(adminPage1.getByText('Start Demo Match')).toBeVisible();
    await adminPage1.screenshot({ path: path.join(SCREENSHOT_DIR, 'demo-mode-start-dialog.png') });

    // Start demo from UI
    await adminPage1.locator('[data-testid="demo-start-confirm"]').click();
    await expect(adminPage1.getByText('Demo Session Active')).toBeVisible({ timeout: 10_000 });
    await adminPage1.screenshot({ path: path.join(SCREENSHOT_DIR, 'demo-mode-active-panel.png') });

    const activeStatusRes = await adminCtx1.request.get(`${BASE_URL}/api/admin/demo-session`);
    const activeData = (await activeStatusRes.json()) as {
      active: { id: string; sessionNumber: number; matchId: string };
    };
    expect(activeData.active).toBeTruthy();

    // Second concurrent coordinator calls Start simultaneously -> both get same active session
    const adminCtx2 = await browser.newContext({ viewport: { width: 1366, height: 800 } });
    await signIn(adminCtx2, 'admin@demo.krikbuzz.local', 'KrikbuzzAdmin@2026!');
    const [r1, r2] = await Promise.all([
      adminCtx1.request.post(`${BASE_URL}/api/admin/demo-session/start`, {
        headers: { Origin: BASE_URL },
        data: {},
      }),
      adminCtx2.request.post(`${BASE_URL}/api/admin/demo-session/start`, {
        headers: { Origin: BASE_URL },
        data: {},
      }),
    ]);
    expect(r1.status()).toBe(200);
    expect(r2.status()).toBe(200);
    const b1 = (await r1.json()) as { session: { id: string }; deduplicated: boolean };
    const b2 = (await r2.json()) as { session: { id: string }; deduplicated: boolean };
    expect(b1.session.id).toBe(activeData.active.id);
    expect(b2.session.id).toBe(activeData.active.id);
    expect(b1.deduplicated).toBe(true);
    expect(b2.deduplicated).toBe(true);

    // Navigate to demo Match Centre and confirm DEMO LIVE badge
    await adminPage1.goto(`${BASE_URL}/matches/${activeData.active.matchId}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(adminPage1.locator('[data-testid="demo-mode-trigger"]')).toContainText('DEMO LIVE', {
      timeout: 15_000,
    });

    // Mobile 390px overflow check
    await adminPage1.setViewportSize({ width: 390, height: 844 });
    await adminPage1.waitForTimeout(300);
    const hasOverflow = await adminPage1.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow).toBe(false);
    await adminPage1.screenshot({ path: path.join(SCREENSHOT_DIR, 'demo-mode-mobile-390.png') });

    // Restart Demo via UI -> creates fresh session number
    await adminPage1.setViewportSize({ width: 1366, height: 800 });
    await adminPage1.locator('[data-testid="demo-mode-trigger"]').click();
    await adminPage1.locator('[data-testid="demo-restart-button"]').click();
    await expect(adminPage1.getByText('Restarting creates a fresh demo session.')).toBeVisible();
    await adminPage1.locator('[data-testid="demo-restart-confirm"]').click();
    await expect(adminPage1.getByText('Demo Session Active')).toBeVisible({ timeout: 10_000 });

    const afterRestartRes = await adminCtx1.request.get(`${BASE_URL}/api/admin/demo-session`);
    const afterRestartData = (await afterRestartRes.json()) as {
      active: { id: string; sessionNumber: number };
    };
    expect(afterRestartData.active.id).not.toBe(activeData.active.id);
    expect(afterRestartData.active.sessionNumber).toBe(activeData.active.sessionNumber + 1);

    // History view shows preserved sessions
    await adminPage1.getByRole('button', { name: /view session history/i }).click();
    await expect(
      adminPage1.getByText(`D-${activeData.active.sessionNumber} · demo`)
    ).toBeVisible({ timeout: 10_000 });
    await adminPage1.screenshot({ path: path.join(SCREENSHOT_DIR, 'demo-mode-history-1366.png') });
    await adminPage1.getByRole('button', { name: 'Back' }).click();

    // Stop Demo via UI confirmation dialog
    await adminPage1.locator('[data-testid="demo-stop-button"]').click();
    await expect(adminPage1.getByText('Stop the current demo session?')).toBeVisible();
    await adminPage1.locator('[data-testid="demo-stop-confirm"]').click();
    await expect(adminPage1.locator('[data-testid="demo-mode-trigger"]')).toContainText(
      'Start Demo Again',
      { timeout: 10_000 }
    );

    // Reject HTTP start against non-demo match (`upcoming-t20`)
    const badMatchRes = await adminCtx1.request.post(`${BASE_URL}/api/admin/demo-session/start`, {
      headers: { Origin: BASE_URL },
      data: { matchId: 'upcoming-t20' },
    });
    expect(badMatchRes.status()).toBe(422);

    await adminCtx2.close();
    await adminCtx1.close();
  });
});
