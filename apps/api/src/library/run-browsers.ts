import { UnprocessableEntityException } from '@nestjs/common';
import { BROWSER_NAMES, phoneOf, type BrowserName } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';

const LABELS: Record<BrowserName, string> = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
  edge: 'Edge',
};

/** Every browser FlowTest knows, and whether the worker of this install could start it. */
export async function runBrowsers(prisma: PrismaClient) {
  const row = await prisma.installSettings.findUnique({
    where: { id: 'install' },
    select: { workerBrowsers: true },
  });
  const found = row?.workerBrowsers ?? [];
  // Until a worker has reported, nothing is ruled out: the run itself says when a browser is missing.
  return BROWSER_NAMES.map((name) => ({
    name,
    available: found.length === 0 || found.includes(name),
  }));
}

/** Refuses a browser this install does not have, before anything is queued with it. */
export async function assertBrowser(prisma: PrismaClient, name: string): Promise<void> {
  const all = await runBrowsers(prisma);
  if (all.find((b) => b.name === name)?.available !== false) return;
  const have = all.filter((b) => b.available).map((b) => LABELS[b.name]);
  throw new UnprocessableEntityException(
    `${LABELS[name as BrowserName]} is not installed on this FlowTest Genius server. Choose ${have.join(' or ')}, or ask an admin to switch to the worker image with all browsers (see "More browsers" in the admin guide).`,
  );
}

interface DeviceDefaults {
  defaultBrowser: string;
  defaultViewport: string;
}

/**
 * The browser and device of a run, a suite run or a schedule: what was asked for, else the project's defaults.
 * A phone chosen without a browser gets the engine the real phone uses, or Chromium where that is not installed.
 */
export async function chooseBrowser(
  prisma: PrismaClient,
  asked: { browser?: BrowserName | undefined; viewport?: string | undefined },
  project: DeviceDefaults,
): Promise<{ browser: string; viewport: string }> {
  const viewport = asked.viewport ?? project.defaultViewport;
  let browser: string = asked.browser ?? project.defaultBrowser;
  const phone = phoneOf(viewport);
  if (phone && !asked.browser && viewport !== project.defaultViewport) {
    const row = await prisma.installSettings.findUnique({
      where: { id: 'install' },
      select: { workerBrowsers: true },
    });
    browser = row?.workerBrowsers.includes(phone.browser) ? phone.browser : 'chromium';
  }
  assertPhoneBrowser(browser, viewport);
  return { browser, viewport };
}

/** Firefox has no phone mode, so that pair is refused before anything is queued with it. */
export function assertPhoneBrowser(browser: string, viewport: string): void {
  const phone = phoneOf(viewport);
  if (phone && browser === 'firefox')
    throw new UnprocessableEntityException(
      `Firefox cannot act as an ${phone.name.startsWith('iPhone') ? 'iPhone' : 'Android phone'}. Choose Chromium, WebKit or Edge, or a window size instead of a phone.`,
    );
}
