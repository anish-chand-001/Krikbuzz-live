import { expect, test } from '@playwright/test';

test('Match Centre shows persisted commentary on mobile and desktop', async ({ page }) => {
  for (const viewport of [{ width: 375, height: 812 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/matches/upcoming-t20');

    const panel = page.getByRole('region', { name: 'AI COMMENTATOR' });
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Steady progress').first()).toBeVisible();
    await expect(panel.getByText('A steady passage keeps the innings moving.').first()).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  }
});
