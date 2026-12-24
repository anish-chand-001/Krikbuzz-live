import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SCREENSHOT_DIR = 'docs/frontend/screenshots';
mkdirSync(SCREENSHOT_DIR, { recursive: true });

const VIEWPORTS = [
  { name: 'mobile-320', width: 320, height: 700 },
  { name: 'mobile-375', width: 375, height: 812 },
  { name: 'mobile-430', width: 430, height: 932 },
  { name: 'tablet-768', width: 768, height: 1024 },
  { name: 'laptop-1366', width: 1366, height: 768 },
  { name: 'desktop-1920', width: 1920, height: 1080 },
] as const;

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    result.scrollWidth,
    `${label}: horizontal overflow (${result.scrollWidth}px > ${result.innerWidth}px)`
  ).toBeLessThanOrEqual(result.innerWidth + 1);
}

test.describe('Krikbuzz Live — Theme System & Responsive Verification', () => {
  test('switches light/dark/system themes, persists across navigation & refresh, and keeps WS Live', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    await expect(page.getByText(/UPCOMING MATCHES|COMPLETED MATCHES/i).first()).toBeVisible({ timeout: 10_000 });

    // 1. Switch to Light mode explicitly
    await page.getByRole('button', { name: 'Light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-light-1366.png`, fullPage: false });

    // 2. Switch to Dark mode explicitly & capture
    await page.getByRole('button', { name: 'Dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-dark-1366.png`, fullPage: false });

    // 3. Navigate to live match centre — theme stays dark & WS connects
    await page.goto('/matches/demo');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-dark-1366.png`, fullPage: false });

    // 4. Refresh — theme persists immediately without reverting
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });

    // 5. Switch theme while on live match — WS stays connected
    await page.getByRole('button', { name: 'Light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByText('WS Live')).toBeVisible();

    // 6. Switch to Dark, open Scorecard tab & capture
    await page.getByRole('button', { name: 'Dark theme' }).click();
    await page.getByRole('tab', { name: /Scorecard/i }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-scorecard-dark-1366.png`, fullPage: false });

    // 7. System preference respects prefers-color-scheme: dark
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('button', { name: 'System theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('has zero horizontal overflow across all 6 viewports on core pages', async ({ page }) => {
    test.setTimeout(120_000);
    // Log in as admin once so /admin renders the full management console
    await page.goto('/login');
    await page.fill('#auth-email', 'admin@demo.krikbuzz.local');
    await page.fill('#auth-password', 'KrikbuzzAdmin@2026!');
    await page.getByRole('button', { name: /Sign in/i }).click();
    await expect(page.getByText(/Signed in successfully/i)).toBeVisible({ timeout: 10_000 });

    await page.evaluate(() => localStorage.setItem('krikbuzz-theme', 'dark'));

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of ['/', '/matches/demo', '/admin', '/login', '/signup']) {
        await page.goto(route);
        await page.waitForTimeout(200);
        await assertNoHorizontalOverflow(page, `${route} @ ${vp.name}`);
      }

      if (vp.width === 375) {
        await page.goto('/');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-dark-375.png`, fullPage: false });

        await page.goto('/matches/demo');
        await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });
        await page.getByRole('button', { name: 'Light theme' }).click();
        await page.waitForTimeout(350);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/match-light-375.png`, fullPage: false });

        await page.getByRole('button', { name: 'Dark theme' }).click();
        await page.goto('/login');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/login-dark-375.png`, fullPage: false });
      }

      if (vp.width === 1366) {
        await page.goto('/admin');
        await expect(page.getByText(/Checking admin access/i)).toBeHidden({ timeout: 10_000 });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-dark-1366.png`, fullPage: false });
      }
    }
  });
});
