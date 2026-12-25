import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { LocalDiskStorage, SecretBox } from '@flowtest/server-kit';
import { loadEnv } from '../src/config.js';
import { executeRun, type Deps } from '../src/execute.js';
import { gateRun } from '../src/suite-gate.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const ready = hasDb && existsSync(executablePath);

const css = (value: string) => ({ locators: [{ kind: 'css' as const, value }] });
const open = [{ id: 'n', type: 'navigate', url: '{{baseUrl}}/' }];
const signIn = [
  { id: 'n', type: 'navigate', url: '{{baseUrl}}/login' },
  { id: 'a', type: 'assertTitle', text: 'Signed in', match: 'contains' },
];
const needsLogin = [
  { id: 'n', type: 'navigate', url: '{{baseUrl}}/secret' },
  { id: 'a', type: 'assertText', target: css('h1'), text: 'Your orders', match: 'contains' },
];
const fails = [
  { id: 'n', type: 'navigate', url: '{{baseUrl}}/' },
  { id: 'a', type: 'assertText', target: css('h1'), text: 'Nothing like this', match: 'contains' },
];

describe.skipIf(!ready)('suite gate: ordered suites and saved login (needs DATABASE_URL)', () => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    const signedIn = /(^|; )session=ok/.test(req.headers.cookie ?? '');
    if (req.url === '/login') {
      res.setHeader('set-cookie', 'session=ok; Path=/');
      res.end('<title>Signed in</title><h1>Welcome</h1>');
    } else if (req.url === '/secret')
      res.end(signedIn ? '<h1>Your orders</h1>' : '<h1>Signed out</h1>');
    else res.end('<title>Home</title><h1>Home</h1>');
  });
  let prisma: PrismaClient;
  let deps: Deps;
  let dir: string;
  let baseUrl = '';
  const secrets = SecretBox.fromEnv({ NODE_ENV: 'test' });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    dir = mkdtempSync(path.join(tmpdir(), 'ft-gate-'));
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

  /** A suite run with one queued run per entry, in order. */
  async function suiteRun(
    tests: { name: string; steps: object[] }[],
    opts: { ordered?: boolean; stopOnFailure?: boolean; login?: number } = {},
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
    const cases = [];
    for (const t of tests)
      cases.push(await prisma.testCase.create({ data: { projectId: project.id, name: t.name } }));
    const sr = await prisma.suiteRun.create({
      data: {
        projectId: project.id,
        name: 'Suite',
        environmentId: env.id,
        ordered: opts.ordered ?? false,
        stopOnFailure: opts.stopOnFailure ?? true,
        loginTestId: opts.login === undefined ? null : cases[opts.login]!.id,
      },
    });
    const runs: string[] = [];
    for (const [i, t] of tests.entries()) {
      const version = await prisma.testVersion.create({
        data: {
          testCaseId: cases[i]!.id,
          version: 1,
          schemaVersion: 4,
          definition: { schemaVersion: 4, steps: t.steps },
        },
      });
      const run = await prisma.run.create({
        data: {
          projectId: project.id,
          testCaseId: cases[i]!.id,
          testVersionId: version.id,
          environmentId: env.id,
          suiteRunId: sr.id,
          suiteOrder: i,
          timeoutMs: 60_000,
        },
      });
      runs.push(run.id);
    }
    return { sr, runs };
  }
  const status = async (id: string) =>
    (await prisma.run.findUniqueOrThrow({ where: { id } })).status;

  /** What the queue does: ask the gate, run when it says go, ask again later when it says wait. */
  async function drain(runs: string[]) {
    for (let round = 0; round < 20; round++) {
      let pending = 0;
      for (const id of runs) {
        if ((await status(id)) !== 'QUEUED') continue;
        const gate = await gateRun(deps, id);
        if (gate === 'go') await executeRun(deps, id);
        else if (gate === 'wait') pending++;
      }
      if (pending === 0) return;
    }
    throw new Error('runs never finished');
  }

  it('lets every test go at once when the suite is not ordered', async () => {
    const { runs } = await suiteRun([
      { name: 'A', steps: open },
      { name: 'B', steps: open },
    ]);
    expect(await Promise.all(runs.map((id) => gateRun(deps, id)))).toEqual(['go', 'go']);
  });

  it('makes a test wait for the ones before it in an ordered suite', async () => {
    const { runs } = await suiteRun(
      [
        { name: 'A', steps: open },
        { name: 'B', steps: open },
      ],
      { ordered: true },
    );
    expect(await gateRun(deps, runs[0]!)).toBe('go');
    expect(await gateRun(deps, runs[1]!)).toBe('wait');
    await executeRun(deps, runs[0]!);
    expect(await gateRun(deps, runs[1]!)).toBe('go');
  });

  it('skips the rest after a failure, with the reason, and still sends the suite summary once', async () => {
    const { sr, runs } = await suiteRun(
      [
        { name: 'First', steps: open },
        { name: 'Breaks', steps: fails },
        { name: 'After', steps: open },
        { name: 'Last', steps: open },
      ],
      { ordered: true },
    );
    await drain(runs);
    expect(await Promise.all(runs.map(status))).toEqual(['PASSED', 'FAILED', 'CANCELLED', 'CANCELLED']);
    const skipped = await prisma.run.findUniqueOrThrow({ where: { id: runs[3]! } });
    expect(skipped.error).toContain('"Breaks"');
    expect(skipped.error).toContain('stops at the first failure');
    expect((await prisma.suiteRun.findUniqueOrThrow({ where: { id: sr.id } })).notifiedAt).not.toBeNull();
  });

  it('runs the rest anyway when stop on failure is off', async () => {
    const { runs } = await suiteRun(
      [
        { name: 'Breaks', steps: fails },
        { name: 'After', steps: open },
      ],
      { ordered: true, stopOnFailure: false },
    );
    await drain(runs);
    expect(await Promise.all(runs.map(status))).toEqual(['FAILED', 'PASSED']);
  });

  it('signs in once: the sign-in test saves the login and the others start with it', async () => {
    // Listed second on purpose: the sign-in test still goes first.
    const { sr, runs } = await suiteRun(
      [
        { name: 'Orders', steps: needsLogin },
        { name: 'Sign in', steps: signIn },
      ],
      { login: 1 },
    );
    expect(await gateRun(deps, runs[0]!)).toBe('wait'); // waits for the sign-in test
    await executeRun(deps, runs[1]!);
    const saved = await prisma.suiteRun.findUniqueOrThrow({ where: { id: sr.id } });
    expect(saved.loginState).toBeTruthy();
    expect(saved.loginState).not.toContain('session'); // encrypted, not the cookie in the clear
    await drain(runs);
    expect(await Promise.all(runs.map(status))).toEqual(['PASSED', 'PASSED']);
    // The saved login is a live session: it is deleted when the suite run is over.
    expect((await prisma.suiteRun.findUniqueOrThrow({ where: { id: sr.id } })).loginState).toBeNull();
  });

  it('skips the other tests when the sign-in test fails', async () => {
    const { runs } = await suiteRun(
      [
        { name: 'Sign in', steps: fails },
        { name: 'Orders', steps: needsLogin },
      ],
      { login: 0 },
    );
    await drain(runs);
    expect(await Promise.all(runs.map(status))).toEqual(['FAILED', 'CANCELLED']);
    const skipped = await prisma.run.findUniqueOrThrow({ where: { id: runs[1]! } });
    expect(skipped.error).toContain('sign-in test "Sign in"');
  });

  it('a test without a saved login still starts signed out', async () => {
    const { runs } = await suiteRun([{ name: 'Orders', steps: needsLogin }]);
    await executeRun(deps, runs[0]!);
    expect(await status(runs[0]!)).toBe('FAILED');
  });
});
