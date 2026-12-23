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

describe.skipIf(!hasDb)(
  'Project health, needs attention and the demo project (needs DATABASE_URL)',
  () => {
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
      await app.listen(0, '127.0.0.1');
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

    async function signIn(email: string) {
      const agent = request.agent(http());
      await agent
        .post('/api/v1/auth/sign-in/email')
        .set('Origin', ORIGIN)
        .send({ email, password: PASSWORD })
        .expect(200);
      return agent;
    }
    async function addMember(owner: ReturnType<typeof request.agent>, orgId: string, role: string) {
      const email = `${role.toLowerCase()}@acme.test`;
      const inv = await owner
        .post(`/api/v1/organizations/${orgId}/invitations`)
        .send({ email, role })
        .expect(201);
      const token = new URL(inv.body.link).searchParams.get('token')!;
      await request(http())
        .post('/api/v1/invitations/accept')
        .send({ token, name: role, password: PASSWORD })
        .expect(204);
      return signIn(email);
    }
    async function world() {
      const setup = await request(http())
        .post('/api/v1/setup')
        .send({
          adminName: 'Olive Owner',
          adminEmail: 'owner@acme.test',
          adminPassword: PASSWORD,
          organizationName: 'Acme QA',
          createSampleProject: false,
        })
        .expect(201);
      const orgId = setup.body.organizationId as string;
      const owner = await signIn('owner@acme.test');
      const admin = await addMember(owner, orgId, 'ADMIN');
      const qa = await addMember(owner, orgId, 'QA_ENGINEER');
      const viewer = await addMember(owner, orgId, 'VIEWER');
      const project = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201))
        .body;
      return { orgId, owner, admin, qa, viewer, projectId: project.id as string };
    }

    async function failingRun(w: Awaited<ReturnType<typeof world>>, name: string, status: string) {
      const test = (
        await w.owner.post(`/api/v1/projects/${w.projectId}/tests`).send({ name }).expect(201)
      ).body;
      const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: test.id } });
      const run = await prisma.run.create({
        data: {
          projectId: w.projectId,
          testCaseId: test.id,
          testVersionId: version.id,
          status: status as never,
          attempts: 1,
          finishedAt: new Date(),
          results: {
            create: {
              status: status as never,
              error: 'Something broke',
              steps: {
                create: [
                  { position: 0, description: 'Open the page', status: 'PASSED' },
                  {
                    position: 1,
                    description: 'Click "Sign in"',
                    status: 'FAILED',
                    error: 'Could not find the Sign in button',
                  },
                ],
              },
            },
          },
        },
      });
      return { test, run };
    }

    it('shows project health and the tests that need attention', async () => {
      const w = await world();
      const before = (await w.owner.get('/api/v1/projects').expect(200)).body.items[0];
      expect(before).toMatchObject({ health: 'NO_RUNS', passRate: null });

      const bad = await failingRun(w, 'Sign in', 'FAILED');
      await failingRun(w, 'Search', 'PASSED');
      const projects = (await w.owner.get('/api/v1/projects').expect(200)).body.items;
      expect(projects[0]).toMatchObject({ health: 'FLAKY', passRate: 50 });

      const dash = (await w.owner.get('/api/v1/dashboard').expect(200)).body;
      expect(dash.projects[0]).toMatchObject({
        health: 'FLAKY',
        passRate: 50,
        kind: 'UI',
        testCount: 2,
        readyCount: 0,
      });
      expect(dash.needsAttention).toEqual([
        expect.objectContaining({
          testId: bad.test.id,
          runId: bad.run.id,
          failedStep: 'Step 2: Click "Sign in"',
          error: 'Could not find the Sign in button',
        }),
      ]);
    });

    it('hides a failure on dismiss and shows it again after a newer failed run', async () => {
      const w = await world();
      const a = await failingRun(w, 'Sign in', 'FAILED');
      const b = await failingRun(w, 'Search', 'FAILED');
      const list = async () =>
        (await w.owner.get('/api/v1/dashboard').expect(200)).body.needsAttention;
      expect(await list()).toHaveLength(2);

      await w.viewer
        .post('/api/v1/dashboard/attention/dismiss')
        .send({ testId: a.test.id })
        .expect(403);
      const one = await w.owner
        .post('/api/v1/dashboard/attention/dismiss')
        .send({ testId: a.test.id })
        .expect(201);
      expect(one.body).toEqual({ dismissed: 1 });
      expect((await list()).map((i: { testId: string }) => i.testId)).toEqual([b.test.id]);

      // The same test failing again brings it back.
      await prisma.run.create({
        data: {
          projectId: a.run.projectId,
          testCaseId: a.test.id,
          testVersionId: a.run.testVersionId,
          status: 'FAILED',
          attempts: 1,
          finishedAt: new Date(),
          createdAt: new Date(Date.now() + 1000),
        },
      });
      expect(await list()).toHaveLength(2);

      const all = await w.owner.post('/api/v1/dashboard/attention/dismiss').send({}).expect(201);
      expect(all.body).toEqual({ dismissed: 2 });
      expect(await list()).toEqual([]);
    });

    it('adds the demo project once, for people only', async () => {
      const w = await world();
      const made = await w.owner.post('/api/v1/projects/sample').expect(201);
      expect(made.body.name).toBe('Sample project');
      const tests = (await w.owner.get(`/api/v1/projects/${made.body.id}/tests`).expect(200)).body;
      expect(tests.items.length).toBe(2);
      await w.owner.post('/api/v1/projects/sample').expect(409);
      await w.viewer.post('/api/v1/projects/sample').expect(403);
    });
  },
);
