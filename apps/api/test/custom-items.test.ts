import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

describe.skipIf(!hasDb)('custom steps and checks (needs DATABASE_URL)', () => {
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
    const project = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body;
    return { orgId, owner, admin, qa, viewer, projectId: project.id as string };
  }

  /** Stands in for the worker: answers "Test this step" with a result chosen by the test. */
  function fakeWorker(result: { ok: boolean; error?: string | null }) {
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/try-custom'))
        return new Response(JSON.stringify({ logs: ['hi'], vars: {}, ...result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      return real(input, init);
    });
    return spy;
  }

  const customStep = (id: string, version: number) => ({
    id: 's1',
    type: 'custom',
    itemId: id,
    version,
    name: 'Apply coupon',
    kind: 'step',
    inputs: { amount: '5' },
  });

  it('lets Owners and Admins write code, everyone else only look', async () => {
    const w = await world();
    const make = (who: typeof w.owner) =>
      who
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'step', name: 'Apply coupon' });
    await make(w.qa).expect(403);
    await make(w.viewer).expect(403);
    const created = (await make(w.admin).expect(201)).body;
    expect(created.kind).toBe('step');
    expect(created.currentVersion).toBe(0);
    expect(created.versions[0]).toMatchObject({
      version: 1,
      status: 'DRAFT',
      tested: false,
      problems: [],
    });
    // The starting template already passes the code checks.
    expect(created.versions[0].code).toContain('page');
    for (const who of [w.qa, w.viewer])
      expect((await who.get(`/api/v1/custom-items/${created.id}`).expect(200)).body.name).toBe(
        'Apply coupon',
      );
    await w.qa
      .post(`/api/v1/custom-items/${created.id}/versions`)
      .send({ inputs: [], code: 'log(1)' })
      .expect(403);
    await make(w.owner).expect(409); // same name
  });

  it('keeps code with problems as a draft and shows the line', async () => {
    const w = await world();
    const item = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'check', name: 'Total is right' })
        .expect(201)
    ).body;
    const saved = (
      await w.owner
        .post(`/api/v1/custom-items/${item.id}/versions`)
        .send({ inputs: [], code: 'const a = 1;\nconst fs = require("fs");\nawait page.title(' })
        .expect(201)
    ).body;
    expect(saved.status).toBe('DRAFT');
    expect(saved.problems.length).toBeGreaterThanOrEqual(2);
    expect(saved.problems[0].line).toBe(2);
    expect(saved.error).toContain('Line 2');
    // Nothing broken reaches the editor lists.
    const list = (await w.qa.get(`/api/v1/projects/${w.projectId}/custom-items`).expect(200)).body
      .items;
    expect(list[0]).toMatchObject({ currentVersion: 0, hasDraft: true });
    // It cannot be tried or published either.
    await w.owner
      .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
      .send({ url: 'https://example.test' })
      .expect(422);
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(422);
  });

  it('needs a good test run for exactly this code before it can be added', async () => {
    const w = await world();
    const item = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'step', name: 'Apply coupon' })
        .expect(201)
    ).body;
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(409);

    const worker = fakeWorker({ ok: false, error: 'the button was not found' });
    const failed = (
      await w.owner
        .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
        .send({ url: 'https://example.test' })
        .expect(200)
    ).body;
    expect(failed).toMatchObject({ ok: false, error: 'the button was not found' });
    expect(failed.version.tested).toBe(false);
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(409);
    worker.mockRestore();

    const good = fakeWorker({ ok: true });
    const passed = (
      await w.owner
        .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
        .send({ url: 'https://example.test' })
        .expect(200)
    ).body;
    expect(passed.version.tested).toBe(true);
    good.mockRestore();

    // Changing the code withdraws the good run.
    const edited = (
      await w.owner
        .post(`/api/v1/custom-items/${item.id}/versions`)
        .send({ inputs: passed.version.inputs, code: `${passed.version.code}\nlog("more");` })
        .expect(201)
    ).body;
    expect(edited.version).toBe(1);
    expect(edited.tested).toBe(false);
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(409);

    const again = fakeWorker({ ok: true });
    await w.owner
      .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
      .send({ url: 'https://example.test' })
      .expect(200);
    again.mockRestore();
    const published = (
      await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(200)
    ).body;
    expect(published.currentVersion).toBe(1);
    expect(published.versions[0].status).toBe('PUBLISHED');
    // A published version is immutable: saving starts the next draft.
    const next = (
      await w.owner
        .post(`/api/v1/custom-items/${item.id}/versions`)
        .send({ inputs: [], code: 'log(2)' })
        .expect(201)
    ).body;
    expect(next.version).toBe(2);
    const detail = (await w.viewer.get(`/api/v1/custom-items/${item.id}`).expect(200)).body;
    expect(detail.currentVersion).toBe(1);
    expect(detail.versions.map((v: { status: string }) => v.status)).toEqual([
      'DRAFT',
      'PUBLISHED',
    ]);
  });

  it('lets a test point at a published version only, so code never enters through a test', async () => {
    const w = await world();
    const item = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'step', name: 'Apply coupon' })
        .expect(201)
    ).body;
    const save = (steps: unknown[]) =>
      w.qa
        .post(`/api/v1/projects/${w.projectId}/tests`)
        .send({ name: `T ${String(Math.random())}`, definition: { schemaVersion: 5, steps } });
    // Draft only: refused.
    await save([customStep(item.id, 1)]).expect(422);
    // Made-up id: refused.
    await save([customStep('00000000-0000-0000-0000-000000000000', 1)]).expect(422);
    const worker = fakeWorker({ ok: true });
    await w.owner
      .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
      .send({ url: 'https://example.test' })
      .expect(200);
    worker.mockRestore();
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(200);
    await save([customStep(item.id, 1)]).expect(201);
    // A version that does not exist is refused.
    await save([customStep(item.id, 2)]).expect(422);
    // A step that smuggles code in is not part of the format.
    const smuggled = { ...customStep(item.id, 1), code: 'process.exit(1)' };
    const res = await save([smuggled]).expect(201);
    expect(JSON.stringify(res.body)).not.toContain('process.exit');
  });

  it('keeps items of one project away from another', async () => {
    const w = await world();
    const other = (await w.owner.post('/api/v1/projects').send({ name: 'Other' }).expect(201)).body;
    const item = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'step', name: 'Apply coupon' })
        .expect(201)
    ).body;
    const worker = fakeWorker({ ok: true });
    await w.owner
      .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
      .send({ url: 'https://example.test' })
      .expect(200);
    worker.mockRestore();
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(200);
    await w.qa
      .post(`/api/v1/projects/${other.id}/tests`)
      .send({
        name: 'Elsewhere',
        definition: { schemaVersion: 5, steps: [customStep(item.id, 1)] },
      })
      .expect(422);
    expect(
      (await w.owner.get(`/api/v1/projects/${other.id}/custom-items`).expect(200)).body.items,
    ).toEqual([]);
  });

  it('stores nothing until Add: a good test run gives a proof, and only that proof adds it', async () => {
    const w = await world();
    const body = { kind: 'step', name: 'Apply coupon', inputs: [], code: 'log(1)' };
    // Without a proof (or with a made-up one) the item is refused and nothing exists.
    await w.owner
      .post(`/api/v1/projects/${w.projectId}/custom-items`)
      .send({ ...body, testProof: 'nope' })
      .expect(409);
    const worker = fakeWorker({ ok: true });
    const tried = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items/try`)
        .send({ ...body, url: 'https://example.test' })
        .expect(200)
    ).body;
    worker.mockRestore();
    expect(tried.ok).toBe(true);
    expect(
      (await w.owner.get(`/api/v1/projects/${w.projectId}/custom-items`).expect(200)).body.items,
    ).toEqual([]);
    // The proof only fits the exact code that was tested.
    await w.owner
      .post(`/api/v1/projects/${w.projectId}/custom-items`)
      .send({ ...body, code: 'log(2)', testProof: tried.testProof })
      .expect(409);
    const added = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ ...body, testProof: tried.testProof })
        .expect(201)
    ).body;
    expect(added.currentVersion).toBe(1);
    expect(added.versions[0]).toMatchObject({ status: 'PUBLISHED', tested: true });
  });

  it('deletes drafts and unused items, but refuses while a test uses the item', async () => {
    const w = await world();
    const draft = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'check', name: 'Half done' })
        .expect(201)
    ).body;
    await w.qa.delete(`/api/v1/custom-items/${draft.id}`).expect(403);
    await w.owner.delete(`/api/v1/custom-items/${draft.id}`).expect(204);
    await w.owner.get(`/api/v1/custom-items/${draft.id}`).expect(404);

    const item = (
      await w.owner
        .post(`/api/v1/projects/${w.projectId}/custom-items`)
        .send({ kind: 'step', name: 'Apply coupon' })
        .expect(201)
    ).body;
    const worker = fakeWorker({ ok: true });
    await w.owner
      .post(`/api/v1/custom-items/${item.id}/versions/1/try`)
      .send({ url: 'https://example.test' })
      .expect(200);
    worker.mockRestore();
    await w.owner.post(`/api/v1/custom-items/${item.id}/versions/1/publish`).send({}).expect(200);
    await w.qa
      .post(`/api/v1/projects/${w.projectId}/tests`)
      .send({ name: 'Checkout', definition: { schemaVersion: 5, steps: [customStep(item.id, 1)] } })
      .expect(201);
    const refused = await w.owner.delete(`/api/v1/custom-items/${item.id}`).expect(409);
    expect(refused.body.error.message).toContain('Checkout');
    await w.owner.get(`/api/v1/custom-items/${item.id}`).expect(200);
  });
});
