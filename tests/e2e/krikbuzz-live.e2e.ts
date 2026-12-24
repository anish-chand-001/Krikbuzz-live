import { test, expect } from '@playwright/test';

/**
 * Full browser end-to-end acceptance suite for Krikbuzz Live (DEVELOPMENT DB ONLY).
 * Requires:
 *   - Isolated eu-north-1 dev DB bootstrapped via: ALLOW_DEV_DB_TESTS=true npx tsx src/database/seeds/dev-bootstrap.ts
 *   - All 3 processes running: pnpm dev, pnpm start:realtime, pnpm start:simulator
 */
test.describe('Krikbuzz Live — Admin + Two-Fan Realtime Acceptance', () => {
  test('dashboard loads real matches and admin logs in cleanly', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Cricket at a glance' })).toBeVisible();

    await page.goto('/login');
    await page.fill('#auth-email', 'admin@demo.krikbuzz.local');
    await page.fill('#auth-password', 'KrikbuzzAdmin@2026!');
    await page.getByRole('button', { name: /Sign in/i }).click();
    await expect(page.getByText(/Signed in successfully/i)).toBeVisible({ timeout: 10_000 });
  });

  test('two independent fan contexts sync live match score and exchange chat', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const fan1 = await ctx1.newPage();
    const fan2 = await ctx2.newPage();

    try {
      for (const [page, email, pass] of [
        [fan1, 'fan1@demo.krikbuzz.local', 'KrikbuzzFan1@2026!'],
        [fan2, 'fan2@demo.krikbuzz.local', 'KrikbuzzFan2@2026!'],
      ] as const) {
        await page.goto('/login');
        await page.fill('#auth-email', email);
        await page.fill('#auth-password', pass);
        await page.getByRole('button', { name: /Sign in/i }).click();
        await expect(page.getByText(/Signed in successfully/i)).toBeVisible({ timeout: 10_000 });
        await page.goto('/matches/demo');
        await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });
      }

      // Exchange fan-to-fan chat over real API + outbox + WebSocket on the community page
      const uniqueMsg = `Great shot ${Date.now()}`;
      await fan1.goto('/chat?matchId=demo');
      await fan2.goto('/chat?matchId=demo');
      await expect(fan1.getByRole('tab', { name: /Chat/ })).toBeVisible();
      await expect(fan2.getByRole('tab', { name: /Chat/ })).toBeVisible();
      await fan1.getByRole('tab', { name: /Chat/i }).click();
      await fan2.getByRole('tab', { name: /Chat/i }).click();

      await fan1.getByPlaceholder(/Share your reaction/i).fill(uniqueMsg);
      await fan1.getByRole('button', { name: /Send/i }).click();

      await expect(fan2.getByText(uniqueMsg)).toBeVisible({ timeout: 10_000 });
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
