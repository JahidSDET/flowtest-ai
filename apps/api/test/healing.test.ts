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

describe.skipIf(!hasDb)('self-healing locators (needs DATABASE_URL)', () => {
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

  const OLD = { kind: 'testId', value: 'email-old' };
  const NEW = { kind: 'label', value: 'Email' };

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
    const test = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({
          name: 'Heal me',
          definition: {
            schemaVersion: 1,
            steps: [
              { id: 's1', type: 'fill', target: { locators: [OLD, NEW] }, value: 'a@b.test' },
            ],
          },
        })
        .expect(201)
    ).body;
    const group = (
      await owner
        .post(`/api/v1/projects/${project.id}/step-groups`)
        .send({
          name: 'Email group',
          definition: {
            schemaVersion: 1,
            steps: [{ id: 'g1', type: 'click', target: { locators: [OLD, NEW] } }],
          },
        })
        .expect(201)
    ).body;
    return { owner, project, test, group };
  }

  /** What the worker writes after a run that healed one step. */
  async function fakeRun(testId: string, projectId: string, stepId: string, groupId?: string) {
    const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: testId } });
    const run = await prisma.run.create({
      data: { projectId, testCaseId: testId, testVersionId: version.id, status: 'PASSED' },
    });
    const result = await prisma.runResult.create({
      data: { runId: run.id, status: 'PASSED' },
    });
    await prisma.stepResult.create({
      data: {
        runResultId: result.id,
        position: 0,
        stepId,
        description: 'Fill Email',
        status: 'PASSED',
        healed: true,
        heals: [
          {
            stepId,
            ...(groupId ? { stepGroupId: groupId } : {}),
            from: OLD,
            to: NEW,
            applied: true,
          },
        ],
      },
    });
    return run.id;
  }

  it('lists healed locators, counts repeats and shows the project setting', async () => {
    const { owner, project, test } = await setup();
    expect(project.selfHealing).toBe('heal');
    await fakeRun(test.id, project.id, 's1');
    await fakeRun(test.id, project.id, 's1');
    const res = await owner.get(`/api/v1/projects/${project.id}/healed-locators`).expect(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      testName: 'Heal me',
      stepId: 's1',
      count: 2,
      from: OLD,
      to: NEW,
    });
    const set = await owner
      .patch(`/api/v1/projects/${project.id}`)
      .send({ selfHealing: 'suggest' })
      .expect(200);
    expect(set.body.selfHealing).toBe('suggest');
  });

  it('applying makes the new locator the first choice, as a new version, and clears the list', async () => {
    const { owner, project, test } = await setup();
    await fakeRun(test.id, project.id, 's1');
    const done = await owner
      .post(`/api/v1/projects/${project.id}/healed-locators/apply`)
      .send({ testId: test.id, stepId: 's1', locator: NEW })
      .expect(200);
    expect(done.body.version).toBe(2);
    const v = (await owner.get(`/api/v1/tests/${test.id}/versions/2`).expect(200)).body;
    const target = v.definition.steps[0].target;
    expect(target.locators[0]).toMatchObject({ ...NEW, pinned: true });
    expect(target.locators).toHaveLength(2);
    const list = await owner.get(`/api/v1/projects/${project.id}/healed-locators`).expect(200);
    expect(list.body.items).toEqual([]);
  });

  it('works for steps inside a step group', async () => {
    const { owner, project, test, group } = await setup();
    await fakeRun(test.id, project.id, 'g1', group.id);
    const list = await owner.get(`/api/v1/projects/${project.id}/healed-locators`).expect(200);
    expect(list.body.items[0]).toMatchObject({
      stepGroupName: 'Email group',
      testId: null,
      stepId: 'g1',
    });
    await owner
      .post(`/api/v1/projects/${project.id}/healed-locators/apply`)
      .send({ stepGroupId: group.id, stepId: 'g1', locator: NEW })
      .expect(200);
    const after = await owner.get(`/api/v1/projects/${project.id}/healed-locators`).expect(200);
    expect(after.body.items).toEqual([]);
  });

  it('refuses a step that is gone and a request that names neither test nor group', async () => {
    const { owner, project, test } = await setup();
    const gone = await owner
      .post(`/api/v1/projects/${project.id}/healed-locators/apply`)
      .send({ testId: test.id, stepId: 'nope', locator: NEW })
      .expect(404);
    expect(gone.body.error.message).toMatch(/not found/);
    await owner
      .post(`/api/v1/projects/${project.id}/healed-locators/apply`)
      .send({ stepId: 's1', locator: NEW })
      .expect(422);
  });
});
