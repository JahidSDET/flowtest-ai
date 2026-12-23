import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

/** The Owner's session, kept for the length of one run (removed in global-setup). */
export const OWNER_STATE = '.e2e-owner-state.json';

/**
 * Opens the app as the Owner the journey left behind. Signs in once per run and reuses that session:
 * the app allows 10 sign-ins a minute, and the spec files share that limit.
 */
export async function openAsOwner(page: Page) {
  if (existsSync(OWNER_STATE)) {
    const state = JSON.parse(await readFile(OWNER_STATE, 'utf8')) as {
      cookies: Parameters<ReturnType<Page['context']>['addCookies']>[0];
    };
    await page.context().addCookies(state.cookies);
    await page.goto('/');
  } else {
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill('olive@acme.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
  }
  await expect(page.locator('#main')).toBeVisible();
  await page.context().storageState({ path: OWNER_STATE });
}
