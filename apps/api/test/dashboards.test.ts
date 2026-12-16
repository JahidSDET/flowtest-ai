import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

describe.skipIf(!hasDb)('dashboards (needs DATABASE_URL)', () => {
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
    const project = (await owner.get('/api/v1/projects').expect(200)).body.items[0];
    return { owner, project };
  }

  async function seed(projectId: string, testId: string) {
    const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: testId } });
    const mk = async (status: 'PASSED' | 'FAILED', error?: string, api?: object) => {
      const run = await prisma.run.create({
        data: {
          projectId,
          testCaseId: testId,
          testVersionId: version.id,
          status,
          startedAt: new Date(Date.now() - 4000),
          finishedAt: new Date(),
        },
      });
      const result = await prisma.runResult.create({ data: { runId: run.id, status } });
      await prisma.stepResult.create({
        data: {
          runResultId: result.id,
          position: 0,
          stepId: 's1',
          description: 'Click Save',
          status: status === 'PASSED' ? 'PASSED' : 'FAILED',
          error: error ?? null,
          healed: status === 'PASSED',
          ...(api ? { api } : {}),
        },
      });
    };
    await mk('PASSED', undefined, {
      request: { method: 'GET', url: 'https://api.test/items/1', headers: {} },
      durationMs: 120,
    });
    await mk('FAILED', 'The "Save" button could not be found on the page.');
    await mk('FAILED', 'The response status is 500, but it should be 200.');
  }

  it('gives everyone the built-in dashboard, lets a person change theirs, and an admin set the default', async () => {
    const { owner } = await setup();
    const first = (await owner.get('/api/v1/dashboard/layout').expect(200)).body;
    expect(first.source).toBe('builtin');
    expect(first.widgets.length).toBeGreaterThan(3);
    expect(first.available.map((a: { id: string }) => a.id)).toContain('healedLocators');

    const org = (
      await owner
        .put('/api/v1/dashboard/layout/default')
        .send({ widgets: [{ id: 'recentRuns', size: 'l' }] })
        .expect(200)
    ).body;
    expect(org).toMatchObject({
      source: 'organization',
      widgets: [{ id: 'recentRuns', size: 'l' }],
    });
    const mine = (
      await owner
        .put('/api/v1/dashboard/layout')
        .send({
          widgets: [
            { id: 'flakyTests', size: 's' },
            { id: 'recentRuns', size: 'm' },
          ],
        })
        .expect(200)
    ).body;
    expect(mine.source).toBe('personal');
    expect(mine.widgets.map((w: { id: string }) => w.id)).toEqual(['flakyTests', 'recentRuns']);
    await owner
      .put('/api/v1/dashboard/layout')
      .send({ widgets: [{ id: 'recentRuns' }, { id: 'recentRuns' }] })
      .expect(422);
    const back = (await owner.delete('/api/v1/dashboard/layout').expect(200)).body;
    expect(back.source).toBe('organization');
  });

  it('answers each widget with data a table, chart or number can draw', async () => {
    const { owner, project } = await setup();
    const test = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({ name: 'Checkout' })
        .expect(201)
    ).body;
    await seed(project.id, test.id);
    const get = async (id: string, q = '') =>
      (await owner.get(`/api/v1/dashboard/widgets/${id}${q}`).expect(200)).body;

    const trend = await get('passRateTrend');
    expect(trend).toMatchObject({ kind: 'trend', unit: 'percent' });
    expect(trend.points[0]).toMatchObject({ value: 33, total: 3 });
    const causes = await get('failuresByCause');
    expect(causes.rows).toEqual(
      expect.arrayContaining([
        ['An element was not found', '1'],
        ['A check did not match', '1'],
      ]),
    );
    expect((await get('flakyTests')).rows[0]).toEqual(['Checkout', '2 of 3', '67%']);
    expect((await get('recentRuns')).rows).toHaveLength(3);
    expect((await get('slowestTests')).rows[0][0]).toBe('Checkout');
    expect((await get('healedLocators')).rows[0]).toEqual(['Checkout', 'Click Save', '1']);
    expect((await get('apiResponseTimes')).rows[0]).toEqual([
      'GET /items/1',
      '1',
      '120 ms',
      '120 ms',
    ]);
    expect((await get('scheduleStatus')).rows).toEqual([]);
    await owner.get('/api/v1/dashboard/widgets/aiUsage').expect(404);
    // Filters narrow the data; an unknown project or widget is not found.
    expect((await get('recentRuns', '?days=7')).rows).toHaveLength(3);
    await owner.get('/api/v1/dashboard/widgets/recentRuns?projectId=nope').expect(404);
    await owner.get('/api/v1/dashboard/widgets/nothing').expect(404);
    await owner.get('/api/v1/dashboard/widgets/recentRuns?days=5').expect(422);
  });
});
