import { UnprocessableEntityException } from '@nestjs/common';
import { BROWSER_NAMES, type BrowserName } from '@flowtest/contracts';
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
    `${LABELS[name as BrowserName]} is not installed on this FlowTest server. Choose ${have.join(' or ')}, or ask an admin to switch to the worker image with all browsers (see "More browsers" in the admin guide).`,
  );
}
