import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { liveToken } from '@flowtest/server-kit';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const def = (steps: object[]) => ({ schemaVersion: 1, steps });
const goto = { id: 's1', type: 'navigate' as const, url: '{{baseUrl}}/login' };

describe.skipIf(!hasDb)('runs (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  const http = () => app.getHttpServer();
  // Stands in for the worker's recorder server.
  const workerCalls: { method: string; url: string; body: string; token?: string }[] = [];
  let workerDown = false;
  let fakeWorker: Server;

  beforeAll(async () => {
    fakeWorker = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += String(c)));
      req.on('end', () => {
        workerCalls.push({
          method: req.method ?? '',
          url: req.url ?? '',
          body,
          token: req.headers['x-flowtest-live'] as string | undefined,
        });
        if (workerDown) return void res.writeHead(500).end('{}');
        if (req.method === 'POST' && req.url === '/sessions') {
          return void res
            .writeHead(201, { 'content-type': 'application/json' })
            .end('{"width":1440,"height":900}');
        }
        if (req.url?.endsWith('/stream')) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: steps\ndata: [{"id":"s1","text":"Open the page"}]\n\n');
          return void res.end('event: closed\ndata: {"reason":"done"}\n\n');
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => fakeWorker.listen(0, '127.0.0.1', r));
    process.env.WORKER_URL = `http://127.0.0.1:${(fakeWorker.address() as AddressInfo).port}`;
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
    fakeWorker.close();
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    app.get(RateLimitGuard).reset();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings" CASCADE',
    );
  });

  type Agent = ReturnType<typeof request.agent>;
  async function signIn(email: string) {
    const agent = request.agent(http());
    await agent
      .post('/api/v1/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD })
      .expect(200);
    return agent;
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
    const inv = await owner
      .post(`/api/v1/organizations/${orgId}/invitations`)
      .send({ email: 'viewer@acme.test', role: 'VIEWER' })
      .expect(201);
    await request(http())
      .post('/api/v1/invitations/accept')
      .send({
        token: new URL(inv.body.link).searchParams.get('token')!,
        name: 'Vi',
        password: PASSWORD,
      })
      .expect(204);
    const viewer = await signIn('viewer@acme.test');
    const projectId = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body
      .id as string;
    return { owner, viewer, projectId, orgId };
  }
  let testCount = 0;
  const makeTest = async (a: Agent, projectId: string, steps: object[]) =>
    (
      await a
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: `Login ${++testCount}`, definition: def(steps) })
        .expect(201)
    ).body as { id: string; currentVersion: number };

  it('queues a run for the saved version, lists it and cancels it while queued', async () => {
    const { owner, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test', isDefault: true })
      .expect(201);
    const test = await makeTest(owner, projectId, [goto]);
    const run = (await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(201)).body;
    expect(run).toMatchObject({
      status: 'QUEUED',
      testVersion: 1,
      environmentName: 'Staging',
      browser: 'chromium',
      startedByName: 'Olive Owner',
    });
    const list = (await owner.get(`/api/v1/tests/${test.id}/runs`).expect(200)).body;
    expect(list.items.map((r: { id: string }) => r.id)).toEqual([run.id]);
    const detail = (await owner.get(`/api/v1/runs/${run.id}`).expect(200)).body;
    expect(detail.results).toEqual([]);
    const cancelled = (await owner.post(`/api/v1/runs/${run.id}/cancel`).expect(200)).body;
    expect(cancelled.status).toBe('CANCELLED');
    // Cancelling again changes nothing.
    await owner.post(`/api/v1/runs/${run.id}/cancel`).expect(200);
    const audit = await prisma.auditEvent.findMany({
      where: { action: { in: ['run.started', 'run.cancelled'] } },
    });
    expect(audit.map((a) => a.action).sort()).toEqual(['run.cancelled', 'run.started']);
  });

  it('labels each run UI, API or UI + API, counting step groups, and filters the history by it', async () => {
    const { owner, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test', isDefault: true })
      .expect(201);
    const send = { id: 'a1', type: 'apiRequest', method: 'GET', url: '/items' };
    const check = {
      id: 'a2',
      type: 'apiAssert',
      check: 'status',
      compare: 'equals',
      expected: '200',
    };
    const v2 = (steps: object[]) => ({ schemaVersion: 2, steps });
    const make = async (name: string, steps: object[]) =>
      (
        await owner
          .post(`/api/v1/projects/${projectId}/tests`)
          .send({ name, definition: v2(steps) })
          .expect(201)
      ).body as { id: string };
    const group = (
      await owner
        .post(`/api/v1/projects/${projectId}/step-groups`)
        .send({ name: 'Call items', definition: { schemaVersion: 2, steps: [send, check] } })
        .expect(201)
    ).body as { id: string };
    const ui = await make('UI only', [goto]);
    const api = await make('API only', [
      { id: 'v', type: 'setVariable', name: 'x', value: '1' },
      send,
      check,
    ]);
    const both = await make('Both', [goto, send, check]);
    const viaGroup = await make('Group of API steps', [
      { id: 'g', type: 'useStepGroup', stepGroupId: group.id },
    ]);
    const kinds: Record<string, string> = {};
    for (const [name, t] of Object.entries({ ui, api, both, viaGroup })) {
      kinds[name] = (await owner.post(`/api/v1/tests/${t.id}/runs`).send({}).expect(201)).body.kind;
    }
    expect(kinds).toEqual({ ui: 'UI', api: 'API', both: 'UI_API', viaGroup: 'API' });
    const names = async (kind?: string) =>
      (
        (
          await owner
            .get(`/api/v1/projects/${projectId}/runs${kind ? `?kind=${kind}` : ''}`)
            .expect(200)
        ).body.items as { testName: string }[]
      )
        .map((r) => r.testName)
        .sort();
    expect(await names()).toHaveLength(4);
    // UI and API also list the runs that did both; UI_API lists only those.
    expect(await names('UI')).toEqual(['Both', 'UI only']);
    expect(await names('API')).toEqual(['API only', 'Both', 'Group of API steps']);
    expect(await names('UI_API')).toEqual(['Both']);
    const dash = (await owner.get('/api/v1/dashboard').expect(200)).body;
    expect(dash.byKind.map((k: { kind: string }) => k.kind)).toEqual(['UI', 'API', 'UI_API']);
    expect(
      dash.recentRuns.every((r: { kind: string }) => ['UI', 'API', 'UI_API'].includes(r.kind)),
    ).toBe(true);
  });
  it('keeps a project test id attribute and refuses one that is not a data- attribute', async () => {
    const { owner, projectId } = await world();
    expect(
      (await owner.get(`/api/v1/projects/${projectId}`).expect(200)).body.testIdAttribute,
    ).toBe('data-testid');
    const updated = await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ testIdAttribute: 'data-cy' })
      .expect(200);
    expect(updated.body.testIdAttribute).toBe('data-cy');
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ testIdAttribute: 'onclick' })
      .expect(422);
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ testIdAttribute: 'data-a b' })
      .expect(422);
  });
  it('deletes finished executions with their files, refuses active ones, and needs write access', async () => {
    const { owner, viewer, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test', isDefault: true })
      .expect(201);
    const test = await makeTest(owner, projectId, [goto]);
    const first = (await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(201)).body;
    const second = (
      await owner.post(`/api/v1/tests/${test.id}/runs`).send({ idempotencyKey: 'two' }).expect(201)
    ).body;
    const url = `/api/v1/projects/${projectId}/runs/delete`;
    // Queued runs cannot be deleted.
    const blocked = await owner.post(url).send({ runIds: [first.id] });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message ?? blocked.text).toMatch(/still queued or running/);
    await owner.post(`/api/v1/runs/${first.id}/cancel`).expect(200);
    await owner.post(`/api/v1/runs/${second.id}/cancel`).expect(200);
    await prisma.artifact.create({
      data: {
        projectId,
        kind: 'screenshot',
        runId: first.id,
        storageKey: `runs/${first.id}/shot.png`,
        contentType: 'image/png',
        bytes: 3,
      },
    });
    await viewer
      .post(url)
      .send({ runIds: [first.id] })
      .expect(403);
    await owner.post(url).send({ runIds: [] }).expect(422);
    await owner
      .post(url)
      .send({ runIds: ['nope'] })
      .expect(404);
    const done = (
      await owner
        .post(url)
        .send({ runIds: [first.id, second.id] })
        .expect(200)
    ).body;
    expect(done).toEqual({ deleted: 2 });
    expect(await prisma.run.count({ where: { projectId } })).toBe(0);
    expect(await prisma.artifact.count({ where: { runId: first.id } })).toBe(0);
    await owner.get(`/api/v1/runs/${first.id}`).expect(404);
    const audit = await prisma.auditEvent.findMany({ where: { action: 'run.deleted' } });
    expect(audit).toHaveLength(1);
  });

  it('lets an API project run without an environment', async () => {
    const { owner } = await world();
    const api = await owner
      .post('/api/v1/projects')
      .send({ name: 'Plain API', kind: 'API' })
      .expect(201);
    const test = (
      await owner
        .post(`/api/v1/projects/${api.body.id}/tests`)
        .send({
          name: 'Full address',
          definition: {
            schemaVersion: 3,
            steps: [
              {
                id: 'r1',
                type: 'apiRequest',
                method: 'GET',
                url: 'https://api.example.test/objects',
                save: [],
              },
            ],
          },
        })
        .expect(201)
    ).body;
    const res = await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(201);
    expect(res.body.environmentName).toBeNull();
    // A UI project still needs an environment.
    const ui = await owner.post('/api/v1/projects').send({ name: 'Plain UI' }).expect(201);
    const uiTest = await makeTest(owner, ui.body.id, [goto]);
    await owner.post(`/api/v1/tests/${uiTest.id}/runs`).send({}).expect(422);
  });

  it('explains what is missing before queueing', async () => {
    const { owner, projectId } = await world();
    const test = await makeTest(owner, projectId, [goto]);
    const noEnv = await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(422);
    expect(noEnv.body.error.message).toContain('no environment');
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const empty = await makeTest(owner, projectId, []);
    const noSteps = await owner.post(`/api/v1/tests/${empty.id}/runs`).send({}).expect(422);
    expect(noSteps.body.error.message).toContain('no steps');
    expect(await prisma.run.count()).toBe(0);
  });

  it('viewers can watch runs but not start or cancel them; unknown runs are 404', async () => {
    const { owner, viewer, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const test = await makeTest(owner, projectId, [goto]);
    await viewer.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(403);
    const run = (await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(201)).body;
    await viewer.get(`/api/v1/runs/${run.id}`).expect(200);
    await viewer.get(`/api/v1/tests/${test.id}/runs`).expect(200);
    await viewer.post(`/api/v1/runs/${run.id}/cancel`).expect(403);
    await owner.get('/api/v1/runs/does-not-exist').expect(404);
  });

  it('lists project history with filters, runs a whole suite and streams a finished run', async () => {
    const { owner, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const suite = (
      await owner
        .post(`/api/v1/projects/${projectId}/suites`)
        .send({ name: 'Checkout' })
        .expect(201)
    ).body;
    const a = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'A', suiteId: suite.id, definition: def([goto]) })
        .expect(201)
    ).body;
    await owner
      .post(`/api/v1/projects/${projectId}/tests`)
      .send({ name: 'B', suiteId: suite.id, definition: def([goto]) })
      .expect(201);
    // An empty test is left out of the suite run.
    await owner
      .post(`/api/v1/projects/${projectId}/tests`)
      .send({ name: 'C', suiteId: suite.id, definition: def([]) })
      .expect(201);
    const sr = (await owner.post(`/api/v1/suites/${suite.id}/runs`).send({}).expect(201)).body;
    expect(sr).toMatchObject({ name: 'Checkout', status: 'QUEUED' });
    expect(sr.counts).toMatchObject({ total: 2, active: 2 });
    const cancelled = (await owner.post(`/api/v1/suite-runs/${sr.id}/cancel`).expect(200)).body;
    expect(cancelled.counts).toMatchObject({ total: 2, other: 2, active: 0 });
    expect(cancelled.status).toBe('CANCELLED');

    const single = (await owner.post(`/api/v1/tests/${a.id}/runs`).send({}).expect(201)).body;
    await owner.post(`/api/v1/runs/${single.id}/cancel`).expect(200);
    const all = (await owner.get(`/api/v1/projects/${projectId}/runs`).expect(200)).body;
    expect(all.items).toHaveLength(3);
    const onlyA = (
      await owner.get(`/api/v1/projects/${projectId}/runs?testId=${a.id}&limit=1`).expect(200)
    ).body;
    expect(onlyA.items).toHaveLength(1);
    expect(onlyA.items[0].testName).toBe('A');
    const page2 = (await owner.get(`/api/v1/projects/${projectId}/runs?limit=2`).expect(200)).body;
    expect(page2.nextCursor).toBeTruthy();
    const failed = (await owner.get(`/api/v1/projects/${projectId}/runs?status=FAILED`).expect(200))
      .body;
    expect(failed.items).toEqual([]);

    // A finished run streams once and closes.
    const stream = await owner.get(`/api/v1/runs/${single.id}/events`).expect(200);
    expect(stream.headers['content-type']).toContain('text/event-stream');
    const first = JSON.parse(stream.text.split('\n')[0]!.replace('data: ', ''));
    expect(first).toMatchObject({ id: single.id, status: 'CANCELLED', results: [] });
  });

  it('keeps the run order and sign-in test of a suite on its suite run', async () => {
    const { owner, viewer, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test', isDefault: true })
      .expect(201);
    const suite = (
      await owner.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'Flow' }).expect(201)
    ).body;
    expect(suite).toMatchObject({ ordered: false, stopOnFailure: true, loginTestId: null });
    const make = async (name: string) =>
      (
        await owner
          .post(`/api/v1/projects/${projectId}/tests`)
          .send({ name, suiteId: suite.id, definition: def([goto]) })
          .expect(201)
      ).body as { id: string };
    const create = await make('Create');
    const edit = await make('Edit');
    const signIn = await make('Sign in');
    const outside = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Elsewhere', definition: def([goto]) })
        .expect(201)
    ).body;
    // The sign-in test must live in the suite, and only writers may change how it runs.
    await owner.patch(`/api/v1/suites/${suite.id}`).send({ loginTestId: outside.id }).expect(422);
    await viewer.patch(`/api/v1/suites/${suite.id}`).send({ ordered: true }).expect(403);
    const saved = (
      await owner
        .patch(`/api/v1/suites/${suite.id}`)
        .send({ ordered: true, stopOnFailure: false, loginTestId: signIn.id })
        .expect(200)
    ).body;
    expect(saved).toMatchObject({ ordered: true, stopOnFailure: false, loginTestId: signIn.id });
    await owner
      .post(`/api/v1/projects/${projectId}/tests/reorder`)
      .send({ parentId: suite.id, orderedIds: [edit.id, create.id, signIn.id] })
      .expect(204);

    const sr = (await owner.post(`/api/v1/suites/${suite.id}/runs`).send({}).expect(201)).body;
    const row = await prisma.suiteRun.findUniqueOrThrow({ where: { id: sr.id } });
    expect(row).toMatchObject({ ordered: true, stopOnFailure: false, loginTestId: signIn.id });
    const runs = await prisma.run.findMany({
      where: { suiteRunId: sr.id },
      orderBy: { suiteOrder: 'asc' },
    });
    // The sign-in test goes first, then the listed order.
    expect(runs.map((r) => r.testCaseId)).toEqual([signIn.id, edit.id, create.id]);
    expect(runs.map((r) => r.suiteOrder)).toEqual([0, 1, 2]);

    // Turning it off again leaves later runs as before.
    await owner.patch(`/api/v1/suites/${suite.id}`).send({ loginTestId: null, ordered: false }).expect(200);
    const again = (await owner.post(`/api/v1/suites/${suite.id}/runs`).send({}).expect(201)).body;
    expect(
      await prisma.suiteRun.findUniqueOrThrow({ where: { id: again.id } }),
    ).toMatchObject({ ordered: false, loginTestId: null });
  });

  it('chooses a sign-in test and marks tests that start signed in', async () => {
    const { owner, viewer, projectId } = await world();
    const signIn = await makeTest(owner, projectId, [goto]);
    const a = await makeTest(owner, projectId, [goto]);
    const b = await makeTest(owner, projectId, [goto]);
    expect((await owner.get(`/api/v1/tests/${a.id}`).expect(200)).body.startSignedIn).toBe(false);
    expect((await owner.get(`/api/v1/projects/${projectId}`).expect(200)).body.signInTestId).toBeNull();
    // Only a test of this project can sign in, and only people who may change settings choose it.
    await owner.put(`/api/v1/projects/${projectId}/sign-in`).send({ testId: 'nope' }).expect(422);
    await viewer.put(`/api/v1/projects/${projectId}/sign-in`).send({ testId: signIn.id }).expect(403);
    const set = await owner
      .put(`/api/v1/projects/${projectId}/sign-in`)
      .send({ testId: signIn.id })
      .expect(200);
    expect(set.body.signInTestId).toBe(signIn.id);

    expect(
      (await owner.patch(`/api/v1/tests/${a.id}`).send({ startSignedIn: true }).expect(200)).body
        .startSignedIn,
    ).toBe(true);
    await owner
      .post(`/api/v1/projects/${projectId}/tests/bulk`)
      .send({ testIds: [a.id, b.id], action: 'setSignedIn', signedIn: true })
      .expect(200);
    const list = (await owner.get(`/api/v1/projects/${projectId}/tests`).expect(200)).body.items;
    expect(list.filter((t: { startSignedIn: boolean }) => t.startSignedIn)).toHaveLength(2);
    await owner
      .post(`/api/v1/projects/${projectId}/tests/bulk`)
      .send({ testIds: [a.id], action: 'setSignedIn' })
      .expect(422);

    // Forget login deletes saved logins; choosing another sign-in test does too.
    await prisma.savedLogin.create({
      data: { key: `${projectId}:none`, projectId, state: 'x' },
    });
    await owner.delete(`/api/v1/projects/${projectId}/saved-login`).expect(204);
    expect(await prisma.savedLogin.count()).toBe(0);
    await prisma.savedLogin.create({ data: { key: `${projectId}:none`, projectId, state: 'x' } });
    await owner.put(`/api/v1/projects/${projectId}/sign-in`).send({ testId: null }).expect(200);
    expect(await prisma.savedLogin.count()).toBe(0);
    await viewer.delete(`/api/v1/projects/${projectId}/saved-login`).expect(403);
  });

  it('runs every test that carries a chosen tag', async () => {
    const { owner, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    // New projects start with Smoke and Regression tags.
    const smoke = (
      await owner.get(`/api/v1/projects/${projectId}/tags`).expect(200)
    ).body.items.find((g: { name: string }) => g.name === 'Smoke');
    const slow = (
      await owner.post(`/api/v1/projects/${projectId}/tags`).send({ name: 'Slow' }).expect(201)
    ).body;
    for (const [name, tagIds] of [
      ['A', [smoke.id]],
      ['B', [smoke.id, slow.id]],
      ['C', [slow.id]],
      ['D', []],
    ] as const)
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name, tagIds, definition: def([goto]) })
        .expect(201);
    const sr = (
      await owner
        .post(`/api/v1/projects/${projectId}/tag-runs`)
        .send({ tagIds: [smoke.id] })
        .expect(201)
    ).body;
    expect(sr).toMatchObject({ name: 'Tag: Smoke', suiteId: null });
    expect(sr.counts.total).toBe(2);
    const both = (
      await owner
        .post(`/api/v1/projects/${projectId}/tag-runs`)
        .send({ tagIds: [smoke.id, slow.id] })
        .expect(201)
    ).body;
    expect(both.counts.total).toBe(3);
    await owner
      .post(`/api/v1/projects/${projectId}/tag-runs`)
      .send({ tagIds: ['no-such-tag'] })
      .expect(422);
    await owner.post(`/api/v1/projects/${projectId}/tag-runs`).send({ tagIds: [] }).expect(422);
  });

  it('honours run options, repeats of an idempotency key, and reports queue health to admins only', async () => {
    const { owner, viewer, projectId, orgId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const test = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Login', definition: def([goto]) })
        .expect(201)
    ).body;
    const body = { retries: 2, stepTimeoutSeconds: 5, timeoutMinutes: 2, idempotencyKey: 'ci-42' };
    const first = (await owner.post(`/api/v1/tests/${test.id}/runs`).send(body).expect(201)).body;
    const again = (await owner.post(`/api/v1/tests/${test.id}/runs`).send(body).expect(201)).body;
    expect(again.id).toBe(first.id);
    expect(first.retries).toBe(2);
    expect(await prisma.run.count()).toBe(1);
    const row = await prisma.run.findUniqueOrThrow({ where: { id: first.id } });
    expect(row).toMatchObject({ stepTimeoutMs: 5000, timeoutMs: 120_000 });
    await owner.post(`/api/v1/tests/${test.id}/runs`).send({ retries: 9 }).expect(422);

    const stats = (await owner.get(`/api/v1/organizations/${orgId}/run-stats`).expect(200)).body;
    expect(stats).toMatchObject({ queued: 1, running: 0 });
    expect(stats.last24h.total).toBe(1);
    await viewer.get(`/api/v1/organizations/${orgId}/run-stats`).expect(403);
  });

  it('creates, validates, pauses and deletes schedules; project defaults reach new runs', async () => {
    const { owner, viewer, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const test = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Login', definition: def([goto]) })
        .expect(201)
    ).body;
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ defaultBrowser: 'firefox', defaultViewport: 'tablet' })
      .expect(200);
    const run = (await owner.post(`/api/v1/tests/${test.id}/runs`).send({}).expect(201)).body;
    expect(run).toMatchObject({ browser: 'firefox', viewport: 'tablet' });
    const chosen = (
      await owner
        .post(`/api/v1/tests/${test.id}/runs`)
        .send({ browser: 'webkit', viewport: 'mobile' })
        .expect(201)
    ).body;
    expect(chosen).toMatchObject({ browser: 'webkit', viewport: 'mobile' });

    // A phone brings its own engine along where the worker has it, and Firefox cannot act as one.
    const start = (body: object) => owner.post(`/api/v1/tests/${test.id}/runs`).send(body);
    const onWorkerWith = (workerBrowsers: string[]) =>
      prisma.installSettings.upsert({
        where: { id: 'install' },
        update: { workerBrowsers },
        create: { id: 'install', workerBrowsers },
      });
    await onWorkerWith(['chromium']);
    const small = (await start({ viewport: 'iphone-17' }).expect(201)).body;
    expect(small).toMatchObject({ browser: 'chromium', viewport: 'iphone-17' });
    await onWorkerWith(['chromium', 'firefox', 'webkit', 'edge']);
    const iphone = (await start({ viewport: 'iphone-17' }).expect(201)).body;
    expect(iphone).toMatchObject({ browser: 'webkit', viewport: 'iphone-17' });
    const android = (await start({ viewport: 'pixel-10' }).expect(201)).body;
    expect(android).toMatchObject({ browser: 'chromium', viewport: 'pixel-10' });
    const refused = await start({ viewport: 'iphone-17', browser: 'firefox' }).expect(422);
    expect(refused.body.error.message).toContain('Firefox cannot act as an iPhone');
    // The project's defaults are checked as a pair.
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ defaultViewport: 'pixel-10' })
      .expect(422);
    await onWorkerWith([]);

    const url = `/api/v1/projects/${projectId}/schedules`;
    const bad = await owner
      .post(url)
      .send({ name: 'x', testId: test.id, cron: 'not a cron' })
      .expect(422);
    expect(bad.body.error.message).toContain('timing');
    await owner.post(url).send({ name: 'x', cron: '0 7 * * *' }).expect(422);
    const sch = (
      await owner
        .post(url)
        .send({
          name: 'Weekday mornings',
          testId: test.id,
          cron: '0 7 * * 1-5',
          timezone: 'Europe/London',
        })
        .expect(201)
    ).body;
    expect(sch).toMatchObject({ targetName: 'Login', enabled: true, browser: 'firefox' });
    expect(sch.nextRuns).toHaveLength(3);
    await viewer.post(url).send({ name: 'v', testId: test.id, cron: '0 7 * * *' }).expect(403);
    expect((await viewer.get(url).expect(200)).body.items).toHaveLength(1);
    const paused = (
      await owner.patch(`/api/v1/schedules/${sch.id}`).send({ enabled: false }).expect(200)
    ).body;
    expect(paused).toMatchObject({ enabled: false, nextRuns: [] });
    await owner.delete(`/api/v1/schedules/${sch.id}`).expect(204);
    expect((await owner.get(url).expect(200)).body.items).toEqual([]);
  });

  it('offers only the browsers the worker reported, for runs, suites, schedules and defaults', async () => {
    const { owner, viewer, projectId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const suite = (
      await owner
        .post(`/api/v1/projects/${projectId}/suites`)
        .send({ name: 'Checkout', parentId: null })
        .expect(201)
    ).body;
    const test = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Pay', suiteId: suite.id, definition: def([goto]) })
        .expect(201)
    ).body;
    const available = async () =>
      (await viewer.get('/api/v1/run-browsers').expect(200)).body.items
        .filter((b: { available: boolean }) => b.available)
        .map((b: { name: string }) => b.name);
    await request(http()).get('/api/v1/run-browsers').expect(401);
    // No worker has reported yet: nothing is ruled out.
    expect(await available()).toEqual(['chromium', 'firefox', 'webkit', 'edge']);
    await owner.post(`/api/v1/suites/${suite.id}/runs`).send({ browser: 'edge' }).expect(201);
    const started = await owner.get(`/api/v1/tests/${test.id}/runs`).expect(200);
    expect(started.body.items[0].browser).toBe('edge');

    await prisma.installSettings.update({
      where: { id: 'install' },
      data: { workerBrowsers: ['chromium', 'firefox'] },
    });
    expect(await available()).toEqual(['chromium', 'firefox']);
    const before = await prisma.run.count();
    const refused = [
      owner.post(`/api/v1/tests/${test.id}/runs`).send({ browser: 'webkit' }),
      owner.post(`/api/v1/suites/${suite.id}/runs`).send({ browser: 'webkit' }),
      owner
        .post(`/api/v1/projects/${projectId}/schedules`)
        .send({ name: 's', testId: test.id, cron: '0 7 * * *', browser: 'webkit' }),
      owner.patch(`/api/v1/projects/${projectId}`).send({ defaultBrowser: 'webkit' }),
    ];
    for (const r of refused)
      expect((await r.expect(422)).body.error.message).toContain(
        'WebKit is not installed on this FlowTest QA server. Choose Chromium or Firefox',
      );
    expect(await prisma.run.count()).toBe(before);
    await owner.post(`/api/v1/tests/${test.id}/runs`).send({ browser: 'firefox' }).expect(201);
  });

  it('scoped API tokens read or write only what they are given, inside their projects', async () => {
    const { owner, projectId, orgId } = await world();
    const other = (await owner.post('/api/v1/projects').send({ name: 'Blog' }).expect(201)).body
      .id as string;
    const test = await makeTest(owner, projectId, [goto]);
    const otherTest = await makeTest(owner, other, [goto]);
    const mint = async (body: object) =>
      (await owner.post(`/api/v1/organizations/${orgId}/api-tokens`).send(body).expect(201))
        .body as {
        token: string;
        scopes: string[];
      };
    const reader = await mint({ name: 'read', scopes: ['read'] });
    expect(reader.scopes).toEqual(['read']);
    const rd = { Authorization: `Bearer ${reader.token}` };
    const projects = (await request(http()).get('/api/v1/projects').set(rd).expect(200)).body;
    expect(projects.items).toHaveLength(2);
    await request(http()).get(`/api/v1/tests/${test.id}`).set(rd).expect(200);
    await request(http())
      .post(`/api/v1/projects/${projectId}/tests`)
      .set(rd)
      .send({ name: 'No', definition: def([goto]) })
      .expect(403);
    await request(http()).post(`/api/v1/tests/${test.id}/runs`).set(rd).send({}).expect(403);

    const writer = await mint({ name: 'write', scopes: ['write'], projectIds: [projectId] });
    const wr = { Authorization: `Bearer ${writer.token}` };
    const created = (
      await request(http())
        .post(`/api/v1/projects/${projectId}/tests`)
        .set(wr)
        .send({ name: 'From Claude', definition: def([goto]) })
        .expect(201)
    ).body;
    await request(http()).delete(`/api/v1/tests/${created.id}`).set(wr).expect(403);
    // creating a project: refused for a token limited to some projects, allowed for an all-projects write token
    await request(http()).post('/api/v1/projects').set(wr).send({ name: 'Nope' }).expect(403);
    await request(http()).post('/api/v1/projects').set(rd).send({ name: 'Nope' }).expect(403);
    const wide = await mint({ name: 'wide', scopes: ['read', 'write', 'run'] });
    const made = await request(http())
      .post('/api/v1/projects')
      .set({ Authorization: `Bearer ${wide.token}` })
      .send({ name: 'From a token', kind: 'API' })
      .expect(201);
    expect(made.body.kind).toBe('API');
    // revoked tokens drop out of the list unless asked for
    await owner
      .delete(
        `/api/v1/api-tokens/${(await prisma.apiToken.findFirstOrThrow({ where: { name: 'wide' } })).id}`,
      )
      .expect(204);
    const active = (await owner.get(`/api/v1/organizations/${orgId}/api-tokens`).expect(200)).body
      .items;
    expect(active.map((t: { name: string }) => t.name)).not.toContain('wide');
    const all = (
      await owner.get(`/api/v1/organizations/${orgId}/api-tokens?includeRevoked=true`).expect(200)
    ).body.items;
    expect(all.map((t: { name: string }) => t.name)).toContain('wide');
    // limited to one project: the other one and its tests do not exist for this token
    expect(
      (await request(http()).get('/api/v1/projects').set(wr).expect(200)).body.items.map(
        (p: { id: string }) => p.id,
      ),
    ).toEqual([projectId]);
    await request(http()).get(`/api/v1/tests/${otherTest.id}`).set(wr).expect(404);
    await request(http())
      .post(`/api/v1/projects/${other}/tests`)
      .set(wr)
      .send({ name: 'No', definition: def([goto]) })
      .expect(404);
    await request(http())
      .post(`/api/v1/organizations/${orgId}/api-tokens`)
      .set(wr)
      .send({ name: 'sneaky' })
      .expect(403);
    await owner
      .post(`/api/v1/organizations/${orgId}/api-tokens`)
      .send({ name: 'bad', scopes: ['read'], projectIds: ['nope'] })
      .expect(422);
    await owner
      .post(`/api/v1/organizations/${orgId}/api-tokens`)
      .send({ name: 'bad', scopes: [] })
      .expect(422);
  });

  it('API tokens start and read runs only; channels validate and hide secrets; reports download', async () => {
    const { owner, viewer, projectId, orgId } = await world();
    await owner
      .post(`/api/v1/projects/${projectId}/environments`)
      .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
      .expect(201);
    const test = (
      await owner
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Login', definition: def([goto]) })
        .expect(201)
    ).body;

    // tokens: admins make them, the secret is shown once, and they are scoped
    await viewer.post(`/api/v1/organizations/${orgId}/api-tokens`).send({ name: 'x' }).expect(403);
    const made = (
      await owner
        .post(`/api/v1/organizations/${orgId}/api-tokens`)
        .send({ name: 'GitHub' })
        .expect(201)
    ).body;
    expect(made.token).toMatch(/^ft_/);
    const listed = (await owner.get(`/api/v1/organizations/${orgId}/api-tokens`).expect(200)).body;
    expect(JSON.stringify(listed)).not.toContain(made.token);
    const bearer = { Authorization: `Bearer ${made.token}` };
    const viaToken = (
      await request(http()).post(`/api/v1/tests/${test.id}/runs`).set(bearer).send({}).expect(201)
    ).body;
    await request(http()).get(`/api/v1/runs/${viaToken.id}`).set(bearer).expect(200);
    await request(http()).get(`/api/v1/projects/${projectId}/tests`).set(bearer).expect(403);
    await request(http()).get('/api/v1/me').set(bearer).expect(403);
    await request(http()).get('/api/v1/me').set({ Authorization: 'Bearer ft_wrong' }).expect(401);
    await owner.delete(`/api/v1/api-tokens/${made.id}`).expect(204);
    await request(http()).get(`/api/v1/runs/${viaToken.id}`).set(bearer).expect(401);

    // channels
    const url = `/api/v1/projects/${projectId}/notification-channels`;
    await owner.post(url).send({ name: 'bad', kind: 'WEBHOOK', target: 'not a url' }).expect(422);
    await owner.post(url).send({ name: 'bad', kind: 'EMAIL', target: 'nope' }).expect(422);
    const ch = (
      await owner
        .post(url)
        .send({
          name: 'Slack',
          kind: 'WEBHOOK',
          format: 'SLACK',
          target: 'http://127.0.0.1:1/hook',
          secret: 's3cret',
        })
        .expect(201)
    ).body;
    expect(ch).toMatchObject({ hasSecret: true, onlyFailures: true });
    expect(JSON.stringify(ch)).not.toContain('s3cret');
    const tested = (await owner.post(`/api/v1/notification-channels/${ch.id}/test`).expect(200))
      .body;
    expect(tested.ok).toBe(false); // nothing listens on that port
    expect((await viewer.get(url).expect(200)).body.emailAvailable).toBe(false);
    await viewer
      .post(url)
      .send({ name: 'v', kind: 'WEBHOOK', target: 'http://x.test' })
      .expect(403);
    await owner.delete(`/api/v1/notification-channels/${ch.id}`).expect(204);

    // reports
    const csv = await owner.get(`/api/v1/runs/${viaToken.id}/report?format=csv`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Run report: Login');
    const xlsx = await owner
      .get(`/api/v1/runs/${viaToken.id}/report?format=xlsx`)
      .buffer(true)
      .parse((res, cb) => {
        const c: Buffer[] = [];
        res.on('data', (d: Buffer) => c.push(d));
        res.on('end', () => cb(null, Buffer.concat(c)));
      })
      .expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await owner
      .get(`/api/v1/runs/${viaToken.id}/report?format=pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const c: Buffer[] = [];
        res.on('data', (d: Buffer) => c.push(d));
        res.on('end', () => cb(null, Buffer.concat(c)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    await owner.get(`/api/v1/runs/${viaToken.id}/report?format=docx`).expect(422);
  });

  it('the in-app recorder checks who you are, passes requests to the worker, and cleans up when the worker is down', async () => {
    const { owner, viewer, projectId } = await world();
    const url = `/api/v1/projects/${projectId}/live-recordings`;
    await owner.post(url).send({ startUrl: 'nope' }).expect(422);
    await viewer.post(url).send({ startUrl: 'https://shop.test' }).expect(403);

    const started = (
      await owner.post(url).send({ startUrl: 'https://shop.test', viewport: 'tablet' }).expect(201)
    ).body as { recordingId: string; width: number; height: number };
    expect(started).toMatchObject({ width: 1440, height: 900 });
    const open = workerCalls.find((c) => c.method === 'POST' && c.url === '/sessions')!;
    expect(JSON.parse(open.body)).toEqual({ recordingId: started.recordingId, viewport: 'tablet' });
    expect(open.token).toBe(liveToken(process.env.ENCRYPTION_KEY));

    const input = `/api/v1/live-recordings/${started.recordingId}/input`;
    await owner.post(input).send({ kind: 'click', x: 10, y: 20 }).expect(200);
    await owner.post(input).send({ kind: 'click', x: -5, y: 20 }).expect(422);
    await owner.post(input).send({ kind: 'explode' }).expect(422);
    const stream = await owner
      .get(`/api/v1/live-recordings/${started.recordingId}/stream`)
      .buffer(true)
      .parse((res, cb) => {
        let t = '';
        res.on('data', (c) => (t += String(c)));
        res.on('end', () => cb(null, t));
      })
      .expect(200);
    expect(stream.headers['content-type']).toContain('text/event-stream');
    expect(String(stream.body)).toContain('Open the page');
    // Someone else's recording looks like it does not exist.
    await viewer.post(input).send({ kind: 'reload' }).expect(404);
    await viewer.get(`/api/v1/live-recordings/${started.recordingId}/stream`).expect(404);

    // With the worker down, the person is told what to check and no empty recording is left open.
    workerDown = true;
    const failed = await owner.post(url).send({ startUrl: 'https://shop.test' }).expect(502);
    expect(JSON.stringify(failed.body)).toContain('worker');
    workerDown = false;
    const open2 = await prisma.recording.count({ where: { projectId, status: 'RECORDING' } });
    expect(open2).toBe(1);
  });
});
