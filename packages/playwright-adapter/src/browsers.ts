import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type LaunchOptions,
} from '@playwright/test';

/** The browsers a run can use. Edge is Microsoft's build of Chromium; WebKit is Safari's engine. */
export const BROWSERS = ['chromium', 'firefox', 'webkit', 'edge'] as const;
export type BrowserName = (typeof BROWSERS)[number];

/** Chromium and Edge speak the same debugging protocol, which some features need. */
export const isChromiumBased = (name: BrowserName) => name === 'chromium' || name === 'edge';

const TYPES: Record<BrowserName, BrowserType> = { chromium, firefox, webkit, edge: chromium };

/** What Playwright needs to start this browser. `chromiumPath` replaces the downloaded Chromium only. */
export function browserLaunch(
  name: BrowserName,
  chromiumPath?: string,
): { type: BrowserType; options: LaunchOptions } {
  return {
    type: TYPES[name],
    options: {
      ...(name === 'edge' ? { channel: 'msedge' } : {}),
      ...(name === 'chromium' && chromiumPath ? { executablePath: chromiumPath } : {}),
    },
  };
}

/** The name `playwright install` knows this browser by. */
export const installName = (name: BrowserName) => (name === 'edge' ? 'msedge' : name);

/** Starts each browser once, one after the other, and returns the ones that work on this machine. */
export async function findBrowsers(chromiumPath?: string): Promise<BrowserName[]> {
  const found: BrowserName[] = [];
  for (const name of BROWSERS) {
    const { type, options } = browserLaunch(name, chromiumPath);
    let browser: Browser | undefined;
    try {
      browser = await type.launch({ ...options, timeout: 30_000 });
      found.push(name);
    } catch {
      // Not installed here.
    } finally {
      await browser?.close().catch(() => undefined);
    }
  }
  return found;
}
