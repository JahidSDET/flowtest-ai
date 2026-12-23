import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createPrisma } from '@flowtest/db';

/**
 * The step-by-step replay of a failed run (runs after the journey, which leaves the Owner behind).
 * No worker runs here, so the run and its replay file are put in place the way the worker stores them.
 */
const PASSWORD = 'correct horse battery';

test('a failed run is replayed step by step, under the real security headers', async ({
  page,
  browser,
}) => {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (/content security policy/i.test(m.text())) problems.push(m.text());
  });
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('olive@acme.test');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#main')).toBeVisible();
  const headers = { Origin: new URL(page.url()).origin };
  const project = await page.request.post('/api/v1/projects', { data: { name: 'Shop' }, headers });
  const projectId = (await project.json()).id as string;
  const steps = [
    { id: 'a', type: 'navigate', url: '/cart' },
    { id: 'b', type: 'click', target: { locators: [{ kind: 'text', value: 'Pay' }] } },
    { id: 'c', type: 'assertUrl', url: '/thanks', match: 'contains' },
  ];
  const made = await page.request.post(`/api/v1/projects/${projectId}/tests`, {
    data: { name: 'Checkout', definition: { schemaVersion: 1, steps } },
    headers,
  });
  expect(made.status()).toBe(201);
  const testId = (await made.json()).id as string;

  const shop = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const picture = async (text: string) => {
    await shop.setContent(`<h1>${text}</h1><button>Pay</button>`);
    return (await shop.screenshot({ type: 'jpeg', quality: 60 })).toString('base64');
  };
  const pictures = [await picture('Your cart'), await picture('Payment failed')];
  await shop.close();
  const step = (position: number, description: string, over: object = {}) => ({
    position,
    depth: 0,
    description,
    status: 'PASSED',
    startMs: position * 1000,
    endMs: position * 1000 + 400,
    ...over,
  });
  const file = Buffer.from(
    JSON.stringify({
      version: 1,
      width: 1280,
      height: 720,
      pictures,
      frames: [
        step(0, 'Go to "/cart"', { after: 0 }),
        step(1, 'Click "Pay"', {
          before: 0,
          after: 1,
          box: { on: 'before', x: 0.006, y: 0.09, width: 0.03, height: 0.03 },
        }),
        step(2, 'Check the address contains "/thanks"', {
          before: 1,
          after: 1,
          status: 'FAILED',
          error: 'The address was still /cart.',
        }),
      ],
      requests: [
        { at: 1100, method: 'POST', url: 'https://shop.test/pay', type: 'fetch', status: 502 },
      ],
    }),
  );
  const id = randomUUID();
  const key = `${id.slice(0, 2)}/${id}.json`;
  await mkdir(`.e2e-storage/${id.slice(0, 2)}`, { recursive: true });
  await writeFile(`.e2e-storage/${key}`, file);

  const prisma = createPrisma();
  let runId: string;
  try {
    const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: testId } });
    const run = await prisma.run.create({
      data: {
        projectId,
        testCaseId: testId,
        testVersionId: version.id,
        status: 'FAILED',
        startedAt: new Date(),
        finishedAt: new Date(),
      },
    });
    runId = run.id;
    const artifact = await prisma.artifact.create({
      data: {
        projectId,
        kind: 'run-replay',
        runId,
        testCaseId: testId,
        storageKey: key,
        contentType: 'application/json',
        bytes: file.length,
      },
    });
    await prisma.runResult.create({ data: { runId, status: 'FAILED', replayId: artifact.id } });
  } finally {
    await prisma.$disconnect();
  }

  await page.goto(`/projects/${projectId}/runs/${runId}`);
  await page.getByRole('link', { name: 'Replay step by step' }).click();
  await expect(page.getByRole('heading', { name: 'Replay of Checkout' })).toBeVisible();
  await expect(page.getByText('The address was still /cart.')).toBeVisible();
  const image = page.getByRole('img', { name: /The page after this step/ });
  await expect
    .poll(() => image.evaluate((x) => (x as unknown as { naturalWidth: number }).naturalWidth))
    .toBe(1280);
  await page.getByRole('button', { name: 'Previous' }).click();
  await expect(page.getByTestId('replay-target')).toBeVisible();
  await expect(page.getByText('https://shop.test/pay')).toBeVisible();

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  // Nothing runs off the side of a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(problems).toEqual([]);
});
