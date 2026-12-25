import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { LocalDiskStorage, SecretBox } from '@flowtest/server-kit';
import { StepSchema } from '@flowtest/test-format';
import { loadEnv } from '../src/config.js';
import { executeRun, type Deps } from '../src/execute.js';
import { dropLoginSteps } from '../src/start-signed-in.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const ready = hasDb && existsSync(executablePath);

const css = (value: string) => ({ locators: [{ kind: 'css' as const, value }] });
const step = (s: Record<string, unknown>) => StepSchema.parse({ id: 'x', ...s });

describe('dropLoginSteps', () => {
  const group = step({ type: 'useStepGroup', stepGroupId: 'g1' });
  const go = step({ type: 'navigate', url: '/pim' });
  it('takes a leading copy of the sign-in steps off, whatever the step ids are', () => {
    expect(dropLoginSteps([{ ...group, id: 'a' }, go], [{ ...group, id: 'b' }])).toEqual([go]);
  });
  it('takes the shared step group off when the sign-in test has more steps after it', () => {
    const check = step({ type: 'assertUrl', url: '/dashboard' });
    expect(dropLoginSteps([group, go], [group, check])).toEqual([go]);
  });
  it('leaves a test alone when it does not start with the sign-in', () => {
    expect(dropLoginSteps([go, group], [group])).toEqual([go, group]);
    expect(dropLoginSteps([go], [])).toEqual([go]);
  });
});

describe.skipIf(!ready)('tests that start signed in (needs DATABASE_URL and a browser)', () => {
  let signIns = 0;
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    const signedIn = /(^|; )session=ok/.test(req.headers.cookie ?? '');
    if (req.url === '/login') {
      if (!signedIn) signIns++; // a visit that already has the cookie is not a sign-in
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
    dir = mkdtempSync(path.join(tmpdir(), 'ft-signin-'));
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
    signIns = 0;
    await prisma.$executeRawUnsafe('TRUNCATE "Organization","Project" CASCADE');
  });

  /** A project with a sign-in test that uses a "Sign in" step group, and helpers to add tests. */
  async function world(opts: { brokenSignIn?: boolean } = {}) {
    const org = await prisma.organization.create({
      data: { name: 'Acme', slug: `acme-${Math.random().toString(36).slice(2)}` },
    });
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Shop' } });
    const env = await prisma.environment.create({
      data: { projectId: project.id, name: 'Local', baseUrl, isDefault: true },
    });
    const group = await prisma.stepGroup.create({
      data: { projectId: project.id, name: 'Sign in' },
    });
    await prisma.stepGroupVersion.create({
      data: {
        stepGroupId: group.id,
        version: 1,
        schemaVersion: 4,
        definition: {
          schemaVersion: 4,
          steps: [
            { id: 'g1', type: 'navigate', url: opts.brokenSignIn ? '{{baseUrl}}/' : '{{baseUrl}}/login' },
            { id: 'g2', type: 'assertTitle', text: 'Signed in', match: 'contains' },
          ],
        },
      },
    });
    const useGroup = { id: 'u', type: 'useStepGroup', stepGroupId: group.id };
    async function addTest(name: string, steps: object[], startSignedIn = false) {
      const tc = await prisma.testCase.create({
        data: { projectId: project.id, name, startSignedIn },
      });
      const tv = await prisma.testVersion.create({
        data: {
          testCaseId: tc.id,
          version: 1,
          schemaVersion: 4,
          definition: { schemaVersion: 4, steps },
        },
      });
      return { tc, tv };
    }
    const signIn = await addTest('Sign in', [useGroup]);
    await prisma.project.update({ where: { id: project.id }, data: { signInTestId: signIn.tc.id } });
    const orders = [
      { id: 'o1', type: 'navigate', url: '{{baseUrl}}/secret' },
      { id: 'o2', type: 'assertText', target: css('h1'), text: 'Your orders', match: 'contains' },
    ];
    async function run(test: { tc: { id: string }; tv: { id: string } }) {
      const r = await prisma.run.create({
        data: {
          projectId: project.id,
          testCaseId: test.tc.id,
          testVersionId: test.tv.id,
          environmentId: env.id,
          timeoutMs: 60_000,
        },
      });
      await executeRun(deps, r.id);
      return prisma.run.findUniqueOrThrow({ where: { id: r.id } });
    }
    return { project, env, useGroup, addTest, orders, run, signIn };
  }

  it('signs in once, reuses the login, and skips the test’s own sign-in group', async () => {
    const w = await world();
    const first = await w.addTest('Orders', [w.useGroup, ...w.orders], true);
    const second = await w.addTest('Orders again', w.orders, true);
    expect((await w.run(first)).status).toBe('PASSED');
    expect(signIns).toBe(1); // the sign-in test ran once; the group inside Orders was skipped
    const saved = await prisma.savedLogin.findMany();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.state).not.toContain('session'); // encrypted
    expect((await w.run(second)).status).toBe('PASSED');
    expect(signIns).toBe(1); // reused: no second sign-in
  });

  it('signs in again when the saved login is too old, or after Forget login', async () => {
    const w = await world();
    const t = await w.addTest('Orders', w.orders, true);
    expect((await w.run(t)).status).toBe('PASSED');
    await prisma.savedLogin.updateMany({ data: { savedAt: new Date(Date.now() - 3_600_000) } });
    expect((await w.run(t)).status).toBe('PASSED');
    expect(signIns).toBe(2);
    await prisma.savedLogin.deleteMany();
    expect((await w.run(t)).status).toBe('PASSED');
    expect(signIns).toBe(3);
  });

  it('leaves a test that did not ask for it signed out', async () => {
    const w = await world();
    const t = await w.addTest('Orders', w.orders, false);
    expect((await w.run(t)).status).toBe('FAILED');
    expect(signIns).toBe(0);
  });

  it('stops with a clear message when the sign-in test does not pass', async () => {
    const w = await world({ brokenSignIn: true });
    const t = await w.addTest('Orders', w.orders, true);
    const r = await w.run(t);
    expect(r.status).toBe('ERROR');
    expect(r.error).toContain('The sign-in test "Sign in" did not pass');
    expect(await prisma.savedLogin.count()).toBe(0);
  });

  it('the sign-in test itself always starts signed out', async () => {
    const w = await world();
    await prisma.testCase.update({ where: { id: w.signIn.tc.id }, data: { startSignedIn: true } });
    expect((await w.run(w.signIn)).status).toBe('PASSED');
    expect(signIns).toBe(1);
  });
});
