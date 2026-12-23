import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReplaySchema } from '@flowtest/contracts';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { LocalDiskStorage, SecretBox } from '@flowtest/server-kit';
import { createDemoServer } from '../../../packages/playwright-adapter/demo/server.mjs';
import { loadEnv } from '../src/config.js';
import { createServer } from 'node:http';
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
    expect(run.results[0]!.videoId).toBeNull(); // nor a video, unless the project asks
  });

  it('sends environment and test request headers, and hides a secret one in the report', async () => {
    const seen: Record<string, unknown>[] = [];
    const target = createServer((req, res) => {
      seen.push(req.headers);
      res.end(JSON.stringify({ gate: req.headers['x-gate'] }));
    });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
    const id = await queueRun('demo-pass', [
      { id: 'n', type: 'navigate', url: '{{baseUrl}}/' },
      { id: 'r', type: 'apiRequest', method: 'GET', url: '/api', headers: [], query: [], save: [] },
    ]);
    const run = await prisma.run.findUniqueOrThrow({
      where: { id },
      include: { testVersion: true },
    });
    await prisma.environment.update({ where: { id: run.environmentId! }, data: { baseUrl: site } });
    await prisma.environmentHeader.createMany({
      data: [
        {
          environmentId: run.environmentId!,
          name: 'X-Gate',
          value: secrets.encrypt('gate-98765'),
          isSecret: true,
        },
        { environmentId: run.environmentId!, name: 'X-Env', value: 'env' },
        { environmentId: run.environmentId!, name: 'X-Off', value: 'no', enabled: false },
      ],
    });
    await prisma.testVersion.update({
      where: { id: run.testVersionId },
      data: {
        definition: {
          ...(run.testVersion.definition as object),
          headers: [{ name: 'X-Env', action: 'set', value: 'test', enabled: true }],
        },
      },
    });
    await executeRun(deps, id);
    target.close();
    const done = await load(id);
    expect(done.status).toBe('PASSED');
    expect(seen.length).toBeGreaterThanOrEqual(2);
    for (const h of seen) expect(h).toMatchObject({ 'x-gate': 'gate-98765', 'x-env': 'test' });
    expect(seen.some((h) => 'x-off' in h)).toBe(false);
    expect(JSON.stringify(done)).not.toContain('gate-98765');
  });

  it('keeps a video of a passing test when the project asks for it', async () => {
    const id = await queueRun('demo-pass');
    const { projectId } = await prisma.run.findUniqueOrThrow({ where: { id } });
    await prisma.project.update({ where: { id: projectId }, data: { recordPassedVideo: true } });
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('PASSED');
    expect(run.results[0]!.videoId).toBeTruthy();
  });

  it('runs only the rows the test chose, with their numbers from the table', async () => {
    const steps = [
      {
        id: 'n',
        type: 'navigate',
        url: '{{baseUrl}}/login?case={{Case}}',
      },
      { id: 'c', type: 'assertUrl', url: 'case=TC-2', match: 'contains' },
    ];
    const id = await queueRun('demo-pass', steps);
    const { projectId, testVersionId } = await prisma.run.findUniqueOrThrow({ where: { id } });
    const table = await prisma.dataTable.create({
      data: {
        projectId,
        name: 'Cases',
        columns: ['Case'],
        rows: [{ Case: 'TC-1' }, { Case: 'TC-2' }, { Case: 'TC-2' }],
      },
    });
    const choose = (dataRows: object) =>
      prisma.testVersion.update({
        where: { id: testVersionId },
        data: { definition: { schemaVersion: 1, steps, dataTableId: table.id, dataRows } },
      });
    await choose({ kind: 'match', column: 'Case', value: 'TC-2' });
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('PASSED');
    expect(run.results.map((r) => r.rowLabel).sort()).toEqual(['Row 2', 'Row 3']);

    await choose({ kind: 'match', column: 'Case', value: 'TC-9' });
    await prisma.run.update({ where: { id }, data: { status: 'QUEUED' } });
    await executeRun(deps, id);
    const none = await load(id);
    expect(none.status).toBe('ERROR');
    expect(none.error).toContain('has "TC-9" in the column "Case"');
  });

  /** Adds a page with one element to the run's project and points the sign-in click at it. */
  async function linkSignInElement(runId: string, archived: boolean) {
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } });
    const page = await prisma.page.create({ data: { projectId: run.projectId, name: 'Login' } });
    const el = await prisma.pageElement.create({
      data: { pageId: page.id, name: 'Sign in button', archivedAt: archived ? new Date() : null },
    });
    await prisma.elementVersion.create({
      data: {
        elementId: el.id,
        version: 1,
        schemaVersion: 2,
        target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
      },
    });
    const steps = loginSteps.map((s) =>
      s.id === 's4'
        ? {
            ...s,
            // The saved copy is wrong on purpose: only the element's own locators can find the button.
            target: {
              elementId: el.id,
              locators: [{ kind: 'role', value: 'button', name: 'Nothing like this' }],
            },
          }
        : s,
    );
    await prisma.testVersion.update({
      where: { id: run.testVersionId },
      data: { definition: { schemaVersion: 1, steps } },
    });
  }

  it("runs a step through its page element, using the element's current locators", async () => {
    const id = await queueRun('demo-pass');
    await linkSignInElement(id, false);
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('PASSED');
    // The report records which element, and which version of its locators, the step used.
    const step = await prisma.stepResult.findFirst({
      where: { stepId: 's4', runResult: { runId: id } },
    });
    expect(step?.elementId).toBeTruthy();
    expect(step?.elementVersion).toBe(1);
  });

  it('fails with a plain message when the element was archived', async () => {
    const id = await queueRun('demo-pass');
    await linkSignInElement(id, true);
    await executeRun(deps, id);
    const run = await load(id);
    expect(run.status).toBe('ERROR');
    expect(run.error).toContain("The element 'Sign in button' on 'Login' was archived");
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
    const replayFile = await prisma.artifact.findUniqueOrThrow({
      where: { id: run.results[0]!.replayId! },
    });
    const replay = ReplaySchema.parse(
      JSON.parse((await deps.storage.get(replayFile.storageKey)).toString()),
    );
    expect(replay.frames.at(-1)).toMatchObject({ status: 'FAILED', error: failed.error });
    expect(JSON.stringify(replay)).not.toContain('not-the-password');
    // ...and always a video, whatever the project setting says.
    const video = await prisma.artifact.findUniqueOrThrow({
      where: { id: run.results[0]!.videoId! },
    });
    expect(video.contentType).toBe('video/webm');
    expect((await deps.storage.get(video.storageKey)).length).toBeGreaterThan(1000);
    expect(Array.isArray(run.results[0]!.logs)).toBe(true);
    expect(steps.slice(0, -1).every((s) => s.status === 'PASSED')).toBe(true);
  });

  it('runs an API-only test, keeps the exchange and hides the secret', async () => {
    const api = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 7, echoedAuth: req.headers.authorization ?? null }));
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    try {
      const id = await queueRun('api-secret-value', [
        {
          id: 'a1',
          type: 'apiRequest',
          method: 'GET',
          url: `${apiUrl}/things`,
          headers: [],
          query: [],
          auth: { kind: 'bearer', token: '{{DEMO_PASSWORD}}' },
          save: [{ variable: 'thingId', from: 'jsonPath', path: '$.id' }],
        },
        {
          id: 'a2',
          type: 'apiAssert',
          check: 'jsonPath',
          path: '$.id',
          compare: 'equals',
          expected: '7',
        },
        { id: 'a3', type: 'setVariable', name: 'x', value: '{{thingId}}' },
      ]);
      await executeRun(deps, id);
      const run = await load(id);
      expect(run.status).toBe('PASSED');
      const steps = run.results[0]!.steps;
      expect(steps.map((x) => x.status)).toEqual(['PASSED', 'PASSED', 'PASSED']);
      const stored = JSON.stringify(steps[0]!.api);
      expect(stored).not.toContain('api-secret-value');
      expect(stored).toContain('***');
      expect(run.results[0]!.traceId).toBeNull();
    } finally {
      api.close();
    }
  });

  it('keeps no response body when the project turns that off, and checks still work', async () => {
    const api = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'private-patient-id' }));
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    try {
      const id = await queueRun('unused', [
        {
          id: 'b1',
          type: 'apiRequest',
          method: 'GET',
          url: `${apiUrl}/patients`,
          headers: [],
          query: [],
          save: [{ variable: 'patient', from: 'jsonPath', path: '$.id' }],
        },
        {
          id: 'b2',
          type: 'apiAssert',
          check: 'jsonPath',
          path: '$.id',
          compare: 'exists',
          expected: '',
        },
      ]);
      const { projectId } = await prisma.run.findUniqueOrThrow({ where: { id } });
      await prisma.project.update({ where: { id: projectId }, data: { storeApiBodies: false } });
      await executeRun(deps, id);
      const run = await load(id);
      expect(run.status).toBe('PASSED');
      const stored = JSON.stringify(run.results[0]!.steps);
      expect(stored).not.toContain('private-patient-id');
      expect(stored).toContain('"bodyOmitted":true');
      expect(stored).toContain('"sizeBytes"');
    } finally {
      api.close();
    }
  });

  it("runs an API test from another project first, with that project's own address and secrets", async () => {
    const api = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 42, auth: req.headers.authorization ?? null }));
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    const apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    try {
      // The calling (UI-side) project has no variable called token and a different address.
      const id = await queueRun('unused', [
        { id: 'k1', type: 'callApiTest', testId: 'placeholder' },
      ]);
      const run = await prisma.run.findUniqueOrThrow({
        where: { id },
        include: { project: true, testVersion: true },
      });
      const apiProject = await prisma.project.create({
        data: { organizationId: run.project.organizationId, name: 'Orders API', kind: 'API' },
      });
      await prisma.environment.create({
        data: { projectId: apiProject.id, name: 'Local', baseUrl: apiUrl, isDefault: true },
      });
      await prisma.variable.create({
        data: {
          projectId: apiProject.id,
          key: 'token',
          value: secrets.encrypt('api-token-secret'),
          isSecret: true,
        },
      });
      const apiTest = await prisma.testCase.create({
        data: { projectId: apiProject.id, name: 'Create order' },
      });
      await prisma.testVersion.create({
        data: {
          testCaseId: apiTest.id,
          version: 1,
          schemaVersion: 3,
          definition: {
            schemaVersion: 3,
            steps: [
              {
                id: 'r1',
                type: 'apiRequest',
                method: 'POST',
                url: '{{baseUrl}}/orders',
                headers: [],
                query: [],
                auth: { kind: 'bearer', token: '{{token}}' },
                save: [{ variable: 'orderId', from: 'jsonPath', path: '$.id' }],
              },
            ],
          },
        },
      });
      await prisma.testVersion.update({
        where: { id: run.testVersionId },
        data: {
          schemaVersion: 3,
          definition: {
            schemaVersion: 3,
            steps: [
              { id: 'k1', type: 'callApiTest', testId: apiTest.id },
              // The id the API test saved is a variable here.
              { id: 'k2', type: 'setVariable', name: 'seen', value: '{{orderId}}' },
              {
                id: 'k3',
                type: 'apiRequest',
                method: 'GET',
                url: `${apiUrl}/orders/{{orderId}}`,
                headers: [],
                query: [],
                save: [],
              },
              {
                id: 'k4',
                type: 'apiAssert',
                check: 'jsonPath',
                path: '$.id',
                compare: 'equals',
                expected: '42',
              },
            ],
          },
        },
      });
      await executeRun(deps, id);
      const done = await load(id);
      expect(done.status).toBe('PASSED');
      const steps = done.results[0]!.steps;
      expect(steps.map((x) => x.status)).toEqual(['PASSED', 'PASSED', 'PASSED', 'PASSED']);
      const stored = JSON.stringify(steps[0]!.api);
      expect(stored).toContain('/orders');
      expect(stored).not.toContain('api-token-secret');
      expect(stored).toContain('***');
    } finally {
      api.close();
    }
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
    expect(run.results[0]!.videoId).toBeNull();
    expect(run.results[0]!.replayId).toBeNull();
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

  it('sends one signed webhook for a failed run, one when it recovers and nothing after', async () => {
    const got: { body: string; sig: string | undefined }[] = [];
    const hook = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        got.push({ body: b, sig: req.headers['x-flowtest-signature'] as string | undefined });
        res.end('ok');
      });
    });
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
    const hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`;
    try {
      const failing = await queueRun('wrong');
      const run = await prisma.run.findUniqueOrThrow({ where: { id: failing } });
      await prisma.notificationChannel.create({
        data: {
          projectId: run.projectId,
          name: 'CI',
          kind: 'WEBHOOK',
          target: hookUrl,
          secret: secrets.encrypt('shh'),
        },
      });
      await executeRun(deps, failing);
      expect(got).toHaveLength(1);
      const payload = JSON.parse(got[0]!.body);
      expect(payload).toMatchObject({ event: 'run.finished', status: 'FAILED', name: 'Login' });
      expect(got[0]!.sig).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(got[0]!.body).not.toContain('wrong');
      const channel = await prisma.notificationChannel.findFirstOrThrow();
      expect(channel.lastStatus).toBe('OK');

      // The next pass says the test is back (recovered messages are on by default).
      const passing = await prisma.run.create({
        data: {
          projectId: run.projectId,
          testCaseId: run.testCaseId,
          testVersionId: run.testVersionId,
          environmentId: run.environmentId,
          timeoutMs: 60_000,
        },
      });
      await prisma.variable.updateMany({
        where: { projectId: run.projectId },
        data: { value: secrets.encrypt('demo-pass') },
      });
      await executeRun(deps, passing.id);
      expect((await load(passing.id)).status).toBe('PASSED');
      expect(got).toHaveLength(2);
      expect(JSON.parse(got[1]!.body).text).toContain('is passing again');

      // A second pass is quiet.
      const again = await prisma.run.create({
        data: {
          projectId: run.projectId,
          testCaseId: run.testCaseId,
          testVersionId: run.testVersionId,
          environmentId: run.environmentId,
          timeoutMs: 60_000,
        },
      });
      await executeRun(deps, again.id);
      expect(got).toHaveLength(2);
    } finally {
      hook.close();
    }
    // Three browser runs, one of them waiting for a failing step: more than the usual 5 seconds on CI.
  }, 30_000);
  it('only tells a channel about the tests and suites it watches', async () => {
    const got: string[] = [];
    const hook = createServer((req, res) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        got.push(b);
        res.end('ok');
      });
    });
    await new Promise<void>((r) => hook.listen(0, '127.0.0.1', r));
    const hookUrl = `http://127.0.0.1:${(hook.address() as AddressInfo).port}/hook`;
    try {
      const failing = await queueRun('wrong');
      const run = await prisma.run.findUniqueOrThrow({ where: { id: failing } });
      const make = (name: string, scopeTestIds: string[]) =>
        prisma.notificationChannel.create({
          data: { projectId: run.projectId, name, kind: 'WEBHOOK', target: hookUrl, scopeTestIds },
        });
      await make('Other test', ['not-this-test']);
      expect(got).toHaveLength(0);
      await executeRun(deps, failing);
      expect(got).toHaveLength(0);

      await make('This test', [run.testCaseId]);
      const again = await prisma.run.create({
        data: {
          projectId: run.projectId,
          testCaseId: run.testCaseId,
          testVersionId: run.testVersionId,
          environmentId: run.environmentId,
          timeoutMs: 60_000,
        },
      });
      await executeRun(deps, again.id);
      expect(got).toHaveLength(1);
    } finally {
      hook.close();
    }
  }, 30_000);
  it('hands generated values to later tests of the same suite run and hides passwords', async () => {
    const first = await queueRun('x', [
      { id: 'g1', type: 'generateValue', kind: 'email', name: 'newEmail' },
      { id: 'g2', type: 'generateValue', kind: 'password', name: 'newPassword' },
      { id: 'g3', type: 'generateValue', kind: 'uuid', name: 'ref' },
    ]);
    const a = await prisma.run.findUniqueOrThrow({ where: { id: first } });
    const suiteRun = await prisma.suiteRun.create({
      data: { projectId: a.projectId, name: 'Suite', environmentId: a.environmentId },
    });
    await prisma.run.update({ where: { id: first }, data: { suiteRunId: suiteRun.id } });
    await executeRun(deps, first);

    // The second test never generates the values; it only uses them.
    const test2 = await prisma.testCase.create({
      data: { projectId: a.projectId, name: 'Second' },
    });
    const steps2 = [
      {
        id: 'u1',
        type: 'setVariable',
        name: 'seen',
        value: '{{newEmail}}|{{ref}}|{{newPassword}}',
      },
    ];
    const v2 = await prisma.testVersion.create({
      data: {
        testCaseId: test2.id,
        version: 1,
        schemaVersion: 1,
        definition: { schemaVersion: 1, steps: steps2 },
      },
    });
    const second = await prisma.run.create({
      data: {
        projectId: a.projectId,
        testCaseId: test2.id,
        testVersionId: v2.id,
        environmentId: a.environmentId,
        suiteRunId: suiteRun.id,
        timeoutMs: 60_000,
      },
    });
    await executeRun(deps, second.id);

    const r1 = await prisma.run.findUniqueOrThrow({ where: { id: first } });
    const values = r1.generatedValues as { name: string; value: string | null; secret: boolean }[];
    const email = values.find((v) => v.name === 'newEmail')!.value!;
    const ref = values.find((v) => v.name === 'ref')!.value!;
    expect(email).toMatch(/@example\.test$/);
    expect(values.find((v) => v.name === 'newPassword')).toMatchObject({
      secret: true,
      value: null,
    });

    const stored = (await prisma.suiteRun.findUniqueOrThrow({ where: { id: suiteRun.id } }))
      .generatedValues as Record<string, { value: string; secret: boolean }>;
    expect(stored.newEmail!.value).toBe(email);
    // The password is kept encrypted, never in the clear.
    expect(stored.newPassword!.secret).toBe(true);
    expect(stored.newPassword!.value).toMatch(/^v\d+\./);

    const run2 = await load(second.id);
    expect(run2.status).toBe('PASSED');
    const shown = run2.results[0]!.steps[0]!.description;
    expect(shown).toContain(`${email}|${ref}|••••`);
  });
});
