import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import type { BrowserName } from './browsers.js';

/**
 * The browsers the real-browser tests use: Chromium, or the comma-separated names in TEST_BROWSERS.
 * Named browsers must be installed; without the setting, a machine that has no Chromium skips these tests.
 */
export const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const named = process.env.TEST_BROWSERS?.split(',').filter(Boolean) as BrowserName[] | undefined;
export const testBrowsers: BrowserName[] = named ?? ['chromium'];
export const noBrowser = !named && !existsSync(executablePath);
