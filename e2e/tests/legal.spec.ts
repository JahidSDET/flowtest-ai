import { expect, test } from '@playwright/test';

// Anyone can read the privacy and terms page without an account.
test('privacy and terms page opens without signing in', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: undefined });
  const page = await ctx.newPage();
  await page.goto('/legal');
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy and terms' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What FlowTest Genius stores' })).toBeVisible();
  await expect(page).toHaveURL(/\/legal$/);
  await ctx.close();
});
