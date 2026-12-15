import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { LocalDiskStorage, SecretBox } from '@flowtest/server-kit';
import { createDemoServer } from '../../../packages/playwright-adapter/demo/server.mjs';
import { loadEnv } from '../src/config.js';
import { runSchedule } from '../src/scheduled.js';
import { executeRun, failStuckRuns, purgeOldArtifacts, type Deps } from '../src/execute.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const ready = hasDb && existsSync(executablePath);

const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
const loginSteps = [
  { id: 's1', type: 'navigate', url: '{{baseUrl}}/login' },
  { id: 's2', type: 'fill', target: label('Email'), value: 'demo@example.com' },
  { id: 's3', type: 'fill', target: label('Password'), value: '{{DEMO_PASSWORD}}' },
  {
    id: 's4',
    type: 'click',
    target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
  },
  { id: 's5', type: 'assertUrl', url: '/dashboard', match: 'contains' },
];

describe.skipIf(!ready)('executeRun (needs DATABASE_URL and a browser)', () => {
  const server = createDemoServer();
  let prisma: PrismaClient;
  let deps: Deps;
  let dir: string;
  let baseUrl = '';
  const secrets = SecretBox.fromEnv({ NODE_ENV: 'test' });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    dir = mkdtempSync(path.join(tmpdir(), 'ft-worker-'));
    prisma = createPrisma();
    deps = {
      prisma,
      storage: new LocalDiskStorage(dir),
      secrets,
      env: loadEnv({
        DATABASE_URL: process.env.DATABASE_URL,
        FLOWTEST_BROWSER_PATH: executablePath,
        STEP_TIMEOUT_MS: '2000',
      }),
      log: { info: () => undefined, error: () => undefined },
    };
  });
  afterAll(async () => {
    server.close();
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "Organization","Project" CASCADE');
  });

  async function queueRun(
    password: string,
    steps: object[] = loginSteps,
    extra: { retries?: number } = {},
  ) {
    const org = await prisma.organization.create({
      data: { name: 'Acme', slug: `acme-${Math.random().toString(36).slice(2)}` },
    });
    const project = await prisma.project.create({
      data: { organizationId: org.id, name: 'Shop' },
    });
    const env = await prisma.environment.create({
      data: { projectId: project.id, name: 'Local', baseUrl, isDefault: true },
    });
    await prisma.variable.create({
      data: {
        projectId: project.id,
        key: 'DEMO_PASSWORD',
        value: secrets.encrypt(password),
        isSecret: true,
      },
    });
    const test = await prisma.testCase.create({ data: { projectId: project.id, name: 'Login' } });
    const version = await prisma.testVersion.create({
      data: {
        testCaseId: test.id,
        version: 1,
        schemaVersion: 1,
        definition: { schemaVersion: 1, steps },
      },
    });
    const run = await prisma.run.create({
      data: {
        projectId: project.id,
        testCaseId: test.id,
        testVersionId: version.id,
        environmentId: env.id,
        timeoutMs: 60_000,
        ...extra,
      },
    });
    return run.id;
  }
  const load = (id: string) =>
    prisma.run.findUniqueOrThrow({
      where: { id },
      include: { results: { include: { steps: { orderBy: { position: 'asc' } } } } },
    });

  it('runs a passing test with a decrypted secret and records every step', async () => {
    const id = await queueRun('demo-pass');
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('PASSED');
    expect(run.startedAt && run.finishedAt).toBeTruthy();
    expect(run.results).toHaveLength(1);
    expect(run.results[0]!.steps.map((s) => s.status)).toEqual(Array(5).fill('PASSED'));
    expect(run.results[0]!.traceId).toBeNull(); // passes keep no trace by default
  });

  it('stores a failure screenshot, hides the secret', async () => {
    const id = await queueRun('not-the-password');
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('FAILED');
    const steps = run.results[0]!.steps;
    const failed = steps.find((s) => s.status === 'FAILED')!;
    expect(failed.error).toBeTruthy();
    expect(JSON.stringify(run)).not.toContain('not-the-password');
    expect(failed.screenshotId).toBeTruthy();
    const art = await prisma.artifact.findUniqueOrThrow({ where: { id: failed.screenshotId! } });
    expect(art.runId).toBe(id);
    expect((await deps.storage.get(art.storageKey)).length).toBeGreaterThan(100);
    // The failed pass keeps a trace and its page logs.
    expect(run.results[0]!.traceId).toBeTruthy();
    const trace = await prisma.artifact.findUniqueOrThrow({
      where: { id: run.results[0]!.traceId! },
    });
    expect(trace.contentType).toBe('application/zip');
    expect(Array.isArray(run.results[0]!.logs)).toBe(true);
    expect(steps.slice(0, -1).every((s) => s.status === 'PASSED')).toBe(true);
  });

  it('stops a running run when cancel is requested', async () => {
    const id = await queueRun('demo-pass', [
      { id: 'w1', type: 'navigate', url: '{{baseUrl}}/login' },
      { id: 'w2', type: 'waitFor', milliseconds: 30000 },
      { id: 'w3', type: 'navigate', url: '{{baseUrl}}/login' },
    ]);
    await prisma.run.update({ where: { id }, data: { cancelRequested: true } });
    await executeRun(deps, id);
    expect((await load(id)).status).toBe('CANCELLED');
  });

  it('skips a run that was cancelled while queued, and fails runs whose worker vanished', async () => {
    const id = await queueRun('demo-pass');
    await prisma.run.update({ where: { id }, data: { status: 'CANCELLED' } });
    await executeRun(deps, id);
    expect((await load(id)).results).toHaveLength(0);

    const stuck = await queueRun('demo-pass');
    await prisma.run.update({
      where: { id: stuck },
      data: { status: 'RUNNING', startedAt: new Date(Date.now() - 3_600_000) },
    });
    expect(await failStuckRuns(deps)).toBe(1);
    expect((await load(stuck)).status).toBe('ERROR');
  });

  it(
    'retries a failed run up to its limit and keeps every attempt',
    { timeout: 30_000 },
    async () => {
      const id = await queueRun('wrong', loginSteps, { retries: 1 });
      await executeRun(deps, id);
      const run = await load(id);
      expect(run.status).toBe('FAILED');
      expect(run.attempts).toBe(2);
      expect(run.results.map((r) => r.attempt).sort()).toEqual([1, 2]);
      const failed = run.results[0]!.steps.find((s) => s.status === 'FAILED')!;
      expect(failed.pageUrl).toContain('/login');
      expect(failed.atMs).toBeGreaterThan(0);
    },
  );

  it('removes old screenshots and traces but keeps the run', async () => {
    const id = await queueRun('wrong');
    await executeRun(deps, id);
    await prisma.artifact.updateMany({
      where: { runId: id },
      data: { createdAt: new Date(Date.now() - 40 * 86_400_000) },
    });
    expect(await purgeOldArtifacts(deps, 30)).toBeGreaterThan(0);
    const run = await load(id);
    expect(run.status).toBe('FAILED');
    expect(run.results[0]!.traceId).toBeNull();
    expect(run.results[0]!.steps.every((s) => s.screenshotId === null)).toBe(true);
    expect(await prisma.artifact.count({ where: { runId: id } })).toBe(0);
    expect(await purgeOldArtifacts(deps, 0)).toBe(0);
  });

  it('turns a schedule into queued runs for each runnable test', async () => {
    const id = await queueRun('demo-pass');
    const run = await prisma.run.findUniqueOrThrow({ where: { id } });
    const sent: unknown[] = [];
    const boss = { send: async (_q: string, d: unknown) => void sent.push(d) } as never;
    const sch = await prisma.schedule.create({
      data: {
        projectId: run.projectId,
        name: 'Nightly',
        testCaseId: run.testCaseId,
        cron: '0 2 * * *',
        browser: 'firefox',
        viewport: 'mobile',
      },
    });
    expect(await runSchedule(deps, boss, sch.id)).toBe(1);
    expect(sent).toHaveLength(1);
    const created = await prisma.run.findMany({ where: { scheduleId: sch.id } });
    expect(created[0]).toMatchObject({ browser: 'firefox', viewport: 'mobile', status: 'QUEUED' });
    expect(
      (await prisma.schedule.findUniqueOrThrow({ where: { id: sch.id } })).lastRunAt,
    ).toBeTruthy();
    await prisma.schedule.update({ where: { id: sch.id }, data: { enabled: false } });
    expect(await runSchedule(deps, boss, sch.id)).toBe(0);
  });
});
