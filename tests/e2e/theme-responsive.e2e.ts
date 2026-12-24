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
  test('switches light/dark themes, persists across navigation & refresh, and keeps WS Live', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Cricket at a glance' })).toBeVisible({ timeout: 10_000 });

    // 1. Switch to Light mode explicitly
    await page.getByRole('switch', { name: /Switch to light theme/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-light-1366.png`, fullPage: false });

    // 2. Switch to Dark mode explicitly & capture
    await page.getByRole('switch', { name: /Switch to dark theme/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-dark-1366.png`, fullPage: false });

    // 3. Navigate to live match centre — theme stays dark & WS connects
    await page.goto('/matches/demo');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('heading', { name: /Current over/ })).toBeVisible();
    const previousOver = page.locator('#panel-balls details').first();
    await expect(previousOver).toBeVisible();
    await expect(previousOver).not.toHaveAttribute('open', '');
    await previousOver.locator('summary').click();
    await expect(previousOver).toHaveAttribute('open', '');
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-dark-1366.png`, fullPage: false });

    // 4. Refresh — theme persists immediately without reverting
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });

    // 5. Switch theme while on live match — WS stays connected
    await page.getByRole('switch', { name: /Switch to light theme/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByText('WS Live')).toBeVisible();

    // 6. Switch to Dark, open Scorecard tab & capture
    await page.getByRole('switch', { name: /Switch to dark theme/ }).click();
    await page.getByRole('tab', { name: /Scorecard/i }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-scorecard-dark-1366.png`, fullPage: false });

    await page.getByRole('tab', { name: 'Live' }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-commentary-dark-1366.png`, fullPage: false });

    await page.getByRole('tab', { name: /AI Analyst/i }).click();
    await expect(page.getByRole('heading', { name: 'AI Cricket Analyst' })).toBeVisible();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-analyst-dark-1366.png`, fullPage: false });

    await page.getByRole('tab', { name: /Ask Match/i }).click();
    await expect(page.getByRole('heading', { name: 'Ask the Match' })).toBeVisible();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/match-ask-dark-1366.png`, fullPage: false });

    // 7. Legacy system preference still resolves correctly without adding a third visible option.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => localStorage.setItem('krikbuzz-theme', 'system'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('keeps primary destinations distinct from match status filters and restores filter history', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/matches?status=live');
    await expect(page.getByRole('heading', { name: 'Matches' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh matches' })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh matches' }).click();

    const mobileNav = page.getByRole('navigation', { name: 'Primary mobile navigation' });
    await expect(mobileNav.getByRole('link')).toHaveCount(4);
    await expect(mobileNav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    await expect(mobileNav.getByRole('link', { name: 'Matches' })).toHaveAttribute('aria-current', 'page');
    await expect(mobileNav.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account');
    await expect(mobileNav.getByRole('link', { name: 'Chat' })).toHaveAttribute('href', '/chat');
    await expect(mobileNav.getByText(/Live|Upcoming|Results/)).toHaveCount(0);

    await expect(page.getByRole('button', { name: /Live/ })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /Upcoming/ }).click();
    await expect(page).toHaveURL(/\/matches\?status=upcoming$/);
    await expect(page.getByRole('button', { name: /Upcoming/ })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: /Results/ }).click();
    await expect(page).toHaveURL(/\/matches\?status=completed$/);
    const statusRail = page.getByRole('group', { name: 'Filter by match status' });
    const railBox = await statusRail.boundingBox();
    const completedBox = await page.getByRole('button', { name: /Results/ }).boundingBox();
    const selectionBox = await statusRail.locator('span > span').boundingBox();
    expect(railBox).not.toBeNull();
    expect(completedBox).not.toBeNull();
    expect(selectionBox).not.toBeNull();
    expect(completedBox!.x + completedBox!.width).toBeLessThanOrEqual(railBox!.x + railBox!.width);
    expect(selectionBox!.x + selectionBox!.width).toBeLessThanOrEqual(railBox!.x + railBox!.width - 4);

    await page.getByRole('button', { name: /Upcoming/ }).click();
    await expect(page).toHaveURL(/\/matches\?status=upcoming$/);
    await page.reload();
    await expect(page.getByRole('button', { name: /Upcoming/ })).toHaveAttribute('aria-pressed', 'true');

    await page.goBack();
    await expect(page).toHaveURL(/\/matches\?status=live$/);
    await expect(page.getByRole('button', { name: /Live/ })).toHaveAttribute('aria-pressed', 'true');
    await page.goForward();
    await expect(page).toHaveURL(/\/matches\?status=upcoming$/);

    await mobileNav.getByRole('link', { name: 'Account' }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();

    await mobileNav.getByRole('link', { name: 'Chat' }).click();
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByRole('heading', { name: 'Chat' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Predictions' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Leaderboard' })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Chat/ })).toBeVisible();
  });

  test('opens completed match cards directly on that match scorecard', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/matches?status=completed');
    const scorecardLink = page.getByRole('link', { name: /View scorecard/ }).first();
    await expect(scorecardLink).toBeVisible();
    await scorecardLink.click();
    await expect(page).toHaveURL(/\/matches\/[^?]+\?tab=scorecard$/);
    await expect(page.getByRole('tab', { name: 'Scorecard' })).toHaveAttribute('aria-selected', 'true');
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

      for (const route of ['/', '/matches', '/matches/demo', '/chat', '/account', '/admin', '/admin/ai-lab', '/login', '/signup']) {
        await page.goto(route);
        await page.waitForTimeout(200);
        await assertNoHorizontalOverflow(page, `${route} @ ${vp.name}`);

        if (route === '/matches' && vp.width <= 768) {
          const themeToggleBox = await page.getByRole('switch').boundingBox();
          const refreshBox = await page.getByRole('button', { name: 'Refresh matches' }).boundingBox();
          expect(themeToggleBox, `${vp.name}: theme toggle should be visible`).not.toBeNull();
          expect(refreshBox, `${vp.name}: refresh should be visible`).not.toBeNull();
          expect(themeToggleBox!.x + themeToggleBox!.width).toBeLessThan(refreshBox!.x);
        }

        if (route === '/matches/demo' && vp.width <= 768) {
          const tabRail = page.getByRole('tablist', { name: 'Match sections' });
          const railBox = await tabRail.boundingBox();
          const activeTabBox = await page.getByRole('tab', { selected: true }).boundingBox();
          const selectionBox = await tabRail.locator('span > span').boundingBox();
          expect(railBox, `${vp.name}: match tabs should fill the available width`).not.toBeNull();
          expect(activeTabBox, `${vp.name}: active match tab should be visible`).not.toBeNull();
          expect(selectionBox, `${vp.name}: sliding selection should be visible`).not.toBeNull();
          expect(activeTabBox!.x).toBeGreaterThanOrEqual(railBox!.x);
          expect(activeTabBox!.x + activeTabBox!.width).toBeLessThanOrEqual(railBox!.x + railBox!.width);
          expect(selectionBox!.x + selectionBox!.width).toBeLessThanOrEqual(railBox!.x + railBox!.width - 2);
        }
      }

      if (vp.width === 375) {
        await page.goto('/');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard-dark-375.png`, fullPage: false });

        await page.goto('/matches?status=upcoming');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/matches-upcoming-dark-375.png`, fullPage: false });

        await page.goto('/account');
        await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/account-dark-375.png`, fullPage: false });

        await page.goto('/chat');
        await expect(page.getByRole('heading', { name: 'Chat' })).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/chat-dark-375.png`, fullPage: false });

        await page.goto('/matches/demo');
        await expect(page.getByText('WS Live')).toBeVisible({ timeout: 10_000 });
        await page.getByRole('button', { name: 'Light theme' }).click();
        await page.waitForTimeout(350);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/match-light-375.png`, fullPage: false });

        await page.getByRole('button', { name: 'Dark theme' }).click();
        await page.goto('/login');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/login-dark-375.png`, fullPage: false });

        await page.goto('/signup');
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/signup-dark-375.png`, fullPage: false });

        await page.goto('/admin/ai-lab');
        await expect(page.getByRole('heading', { name: /Gnani AI Lab/i })).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-ai-lab-dark-375.png`, fullPage: false });
      }

      if (vp.width === 1366) {
        await page.goto('/matches?status=live');
        await expect(page.getByRole('heading', { name: 'Matches' })).toBeVisible();
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/matches-live-dark-1366.png`, fullPage: false });

        await page.goto('/admin');
        await expect(page.getByText(/Checking admin access/i)).toBeHidden({ timeout: 10_000 });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-dark-1366.png`, fullPage: false });

        await page.goto('/admin/ai-lab');
        await expect(page.getByRole('heading', { name: /Gnani AI Lab/i })).toBeVisible({ timeout: 10_000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-ai-lab-dark-1366.png`, fullPage: false });
      }
    }
  });
});
