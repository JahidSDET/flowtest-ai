import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const FILES = [
  {
    path: 'tests/login.spec.ts',
    content: `import { test, expect } from '@playwright/test';
import { LoginPage } from '../pages/login';
test('signs in @smoke', async ({ page }) => {
  await new LoginPage(page).open();
  await page.getByLabel('User').fill(process.env.APP_USER!);
  await expect(page).toHaveURL(/home/);
});
test('drags', async ({ page }) => {
  await page.goto('/board');
  await page.locator('#a').dragTo(page.locator('#b'));
});
test.skip('old', async ({ page }) => { await page.goto('/old'); });`,
  },
  {
    path: 'pages/login.ts',
    content: `export class LoginPage { constructor(private page) {} async open() { await this.page.goto('/login'); } }`,
  },
];

describe.skipIf(!process.env.DATABASE_URL)('Playwright import (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/setup.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    await configureApp(app);
    await app.init();
    prisma = createPrisma();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    app.get(RateLimitGuard).reset();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
    );
  });

  async function setup() {
    await request(http())
      .post('/api/v1/setup')
      .send({
        adminName: 'Olive Owner',
        adminEmail: 'owner@acme.test',
        adminPassword: PASSWORD,
        organizationName: 'Acme QA',
      })
      .expect(201);
    const owner = request.agent(http());
    await owner
      .post('/api/v1/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: 'owner@acme.test', password: PASSWORD })
      .expect(200);
    const project = (
      await owner.post('/api/v1/projects').send({ name: 'Imported tests' }).expect(201)
    ).body as { id: string };
    return { owner, base: `/api/v1/projects/${project.id}` };
  }

  it('shows what each test becomes without saving, then imports the chosen ones', async () => {
    const { owner, base } = await setup();
    const pre = (await owner.post(`${base}/playwright/preview`).send({ files: FILES }).expect(200))
      .body;
    expect(pre.tests).toMatchObject([
      { name: 'signs in', tags: ['smoke'], skipped: false, exists: false, issues: [] },
      { name: 'drags', hasChecks: false, issues: [{ level: 'missing', line: 10 }] },
      { name: 'old', skipped: true },
    ]);
    expect(pre.tests[0].steps[0]).toEqual({ text: 'Go to {{baseUrl}}/login', missing: false });
    expect(pre.tests[1].steps[1].missing).toBe(true);
    expect(pre.variables).toEqual(['APP_USER']);
    expect((await owner.get(`${base}/tests`).expect(200)).body.items).toEqual([]);

    const done = (await owner.post(`${base}/playwright/import`).send({ files: FILES }).expect(200))
      .body;
    expect(done).toMatchObject({
      created: 2,
      suites: [{ name: 'login' }],
      tests: [
        { name: 'signs in', missing: 0 },
        { name: 'drags', missing: 1 },
      ],
      variables: ['APP_USER'],
    });
    const { items } = (await owner.get(`${base}/tests`).expect(200)).body;
    expect(
      items.map((t: { name: string; tags: { name: string }[] }) => [
        t.name,
        t.tags.map((x) => x.name),
      ]),
    ).toEqual([
      ['signs in', ['Smoke']],
      ['drags', ['finish import']],
    ]);
    const saved = (await owner.get(`/api/v1/tests/${items[1].id}`).expect(200)).body;
    expect(saved.definition.steps[1]).toMatchObject({ type: 'addNote' });

    // Again: the same suite, and names that do not clash.
    const again = (
      await owner
        .post(`${base}/playwright/import`)
        .send({ files: FILES, keys: [pre.tests[0].key] })
        .expect(200)
    ).body;
    expect(again.tests).toMatchObject([{ name: 'signs in (2)' }]);
    expect(again.suites).toEqual(done.suites);
  });

  it('refuses what it cannot import, in plain words', async () => {
    const { owner, base } = await setup();
    const send = (body: object, at = base) => owner.post(`${at}/playwright/import`).send(body);
    const none = await send({ files: [{ path: 'a.ts', content: 'export {}' }] }).expect(422);
    expect(JSON.stringify(none.body)).toContain('No Playwright tests were found');
    await send({ files: [] }).expect(422);
    await send({ files: FILES, suiteId: 'nope' }).expect(404);
    const loop = `const f = (n) => n === 0 ? 1 : f(n - 1) + f(n - 1); f(60);`;
    await send({ files: [{ path: 'a.spec.ts', content: loop }] }).expect(422);
    const api = (
      await owner.post('/api/v1/projects').send({ name: 'Requests', kind: 'API' }).expect(201)
    ).body;
    const wrong = await send({ files: FILES }, `/api/v1/projects/${api.id}`).expect(422);
    expect(JSON.stringify(wrong.body)).toContain('UI project');
    await request(http()).post(`${base}/playwright/import`).send({ files: FILES }).expect(401);
  });
});
