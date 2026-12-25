import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { SecretBox } from '@flowtest/server-kit';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

const click = (id: string, name = 'Sign in') => ({
  id,
  type: 'click' as const,
  target: { locators: [{ kind: 'role' as const, value: 'button', name }] },
});
const def = (...steps: object[]) => ({ schemaVersion: 1, steps });

describe('SecretBox', () => {
  const box = new SecretBox(Buffer.alloc(32, 7));
  it('round-trips, never repeats, and refuses tampering', () => {
    const a = box.encrypt('hunter2');
    expect(a).not.toContain('hunter2');
    expect(box.encrypt('hunter2')).not.toBe(a);
    expect(box.decrypt(a)).toBe('hunter2');
    const parts = a.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => box.decrypt(parts.join('.'))).toThrow();
    expect(() => new SecretBox(Buffer.alloc(16))).toThrow(/32 bytes/);
  });
});

describe.skipIf(!hasDb)('projects and test library (needs DATABASE_URL)', () => {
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
  const makeTest = async (
    a: ReturnType<typeof request.agent>,
    projectId: string,
    name = 'Login works',
    extra: object = {},
  ) =>
    (
      await a
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name, ...extra })
        .expect(201)
    ).body;

  describe('projects', () => {
    it('creates, lists, renames and refuses duplicate names', async () => {
      const { qa, projectId } = await world();
      await qa.post('/api/v1/projects').send({ name: 'Shop' }).expect(409);
      await qa.patch(`/api/v1/projects/${projectId}`).send({ name: 'Webshop' }).expect(200);
      const list = await qa.get('/api/v1/projects').expect(200);
      expect(list.body.items.map((p: { name: string }) => p.name)).toEqual(['Webshop']);
      await qa.post('/api/v1/projects').send({ name: '  ' }).expect(422);
    });
    it('refuses project names that differ only by case or spaces', async () => {
      const { qa, projectId } = await world();
      await qa.post('/api/v1/projects').send({ name: '  shop ' }).expect(409);
      const other = (await qa.post('/api/v1/projects').send({ name: 'Other' }).expect(201)).body;
      await qa.patch(`/api/v1/projects/${other.id}`).send({ name: 'SHOP' }).expect(409);
      // Changing only the case of its own name is fine.
      await qa.patch(`/api/v1/projects/${projectId}`).send({ name: 'SHOP' }).expect(200);
    });
    it('viewers cannot create or edit, qa cannot archive, admins can', async () => {
      const { viewer, qa, admin, projectId } = await world();
      await viewer.get(`/api/v1/projects/${projectId}`).expect(200);
      await viewer.post('/api/v1/projects').send({ name: 'Nope' }).expect(403);
      await viewer.patch(`/api/v1/projects/${projectId}`).send({ name: 'x' }).expect(403);
      await qa.post(`/api/v1/projects/${projectId}/archive`).expect(403);
      await admin.post(`/api/v1/projects/${projectId}/archive`).expect(200);
      expect((await qa.get('/api/v1/projects').expect(200)).body.items).toHaveLength(0);
      const archived = await qa.get('/api/v1/projects?status=archived').expect(200);
      expect(archived.body.items[0].archived).toBe(true);
      await admin.post(`/api/v1/projects/${projectId}/unarchive`).expect(200);
      expect((await qa.get('/api/v1/projects').expect(200)).body.items).toHaveLength(1);
    });
    it('an archived project is read-only', async () => {
      const { admin, qa, projectId } = await world();
      await admin.post(`/api/v1/projects/${projectId}/archive`).expect(200);
      const res = await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'T' })
        .expect(409);
      expect(res.body.error.message).toMatch(/archived/);
      await qa
        .post(`/api/v1/projects/${projectId}/environments`)
        .send({ name: 'x', baseUrl: 'https://x.test' })
        .expect(409);
      await qa.get(`/api/v1/projects/${projectId}/tests`).expect(200);
    });
  });

  describe('environments and variables', () => {
    it('validates the URL, picks one default and promotes another when the default goes', async () => {
      const { qa, viewer, projectId } = await world();
      const bad = await qa
        .post(`/api/v1/projects/${projectId}/environments`)
        .send({ name: 'Staging', baseUrl: 'staging.test' })
        .expect(422);
      expect(bad.body.error.message).toMatch(/http/);
      const a = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://staging.test' })
          .expect(201)
      ).body;
      const b = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Prod', baseUrl: 'https://prod.test' })
          .expect(201)
      ).body;
      expect([a.isDefault, b.isDefault]).toEqual([true, false]);
      await qa
        .post(`/api/v1/projects/${projectId}/environments`)
        .send({ name: 'Prod', baseUrl: 'https://p.test' })
        .expect(409);
      await qa.patch(`/api/v1/environments/${b.id}`).send({ isDefault: true }).expect(200);
      let list = (await viewer.get(`/api/v1/projects/${projectId}/environments`).expect(200)).body
        .items;
      expect(
        list
          .filter((e: { isDefault: boolean }) => e.isDefault)
          .map((e: { name: string }) => e.name),
      ).toEqual(['Prod']);
      await qa.patch(`/api/v1/environments/${b.id}`).send({ isDefault: false }).expect(422);
      await qa.delete(`/api/v1/environments/${b.id}`).expect(204);
      list = (await viewer.get(`/api/v1/projects/${projectId}/environments`).expect(200)).body
        .items;
      expect(list).toHaveLength(1);
      expect(list[0].isDefault).toBe(true);
      await viewer.delete(`/api/v1/environments/${a.id}`).expect(403);
    });

    it('saves request headers, encrypts secret values, keeps them when left out and refuses browser-owned names', async () => {
      const { qa, viewer, projectId } = await world();
      const env = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://s.test' })
          .expect(201)
      ).body;
      const url = `/api/v1/environments/${env.id}/headers`;
      await qa
        .put(url)
        .send({ headers: [{ name: 'Host', value: 'x' }] })
        .expect(422);
      await qa
        .put(url)
        .send({ headers: [{ name: 'X-Env' }] })
        .expect(422);
      const saved = (
        await qa
          .put(url)
          .send({
            headers: [
              { name: 'X-Env', value: 'staging' },
              { name: 'Authorization', value: 'Bearer top-secret', isSecret: true },
              { name: 'X-Gone', action: 'remove' },
            ],
          })
          .expect(200)
      ).body.items;
      expect(saved.map((h: { name: string }) => h.name)).toEqual([
        'X-Env',
        'Authorization',
        'X-Gone',
      ]);
      expect(saved[1]).toMatchObject({ value: null, hasValue: true, isSecret: true });
      const row = await prisma.environmentHeader.findFirstOrThrow({
        where: { name: 'Authorization' },
      });
      expect(row.value).not.toContain('top-secret');
      // Sending the id without a value keeps the stored secret.
      await qa
        .put(url)
        .send({ headers: [{ id: saved[1].id, name: 'Authorization', isSecret: true }] })
        .expect(200);
      const again = await prisma.environmentHeader.findFirstOrThrow({
        where: { name: 'Authorization' },
      });
      expect(again.value).toBe(row.value);
      const listed = (await viewer.get(url).expect(200)).body.items;
      expect(listed).toHaveLength(1);
      expect(JSON.stringify(listed)).not.toContain('top-secret');
      await viewer.put(url).send({ headers: [] }).expect(403);
    });

    it('saves many variables at once, updates existing names and encrypts secrets', async () => {
      const { qa, viewer, projectId } = await world();
      const url = `/api/v1/projects/${projectId}/variables/bulk`;
      const first = await qa
        .post(url)
        .send({
          variables: [
            { key: 'USER_EMAIL', value: 'a@b.test' },
            { key: 'API_TOKEN', value: 'tok-12345', isSecret: true },
          ],
        })
        .expect(200);
      expect(first.body).toEqual({ created: 2, updated: 0 });
      const again = await qa
        .post(url)
        .send({ variables: [{ key: 'USER_EMAIL', value: 'c@d.test' }] })
        .expect(200);
      expect(again.body).toEqual({ created: 0, updated: 1 });
      const list = (await qa.get(`/api/v1/projects/${projectId}/variables`).expect(200)).body.items;
      expect(list.find((v: { key: string }) => v.key === 'USER_EMAIL').value).toBe('c@d.test');
      expect(JSON.stringify(list)).not.toContain('tok-12345');
      const row = await prisma.variable.findFirstOrThrow({
        where: { projectId, key: 'API_TOKEN' },
      });
      expect(row.value.startsWith('v1.')).toBe(true);
      await qa
        .post(url)
        .send({ variables: [{ key: 'bad name', value: 'x' }] })
        .expect(422);
      await qa
        .post(url)
        .send({ environmentId: 'nope', variables: [{ key: 'A', value: 'x' }] })
        .expect(404);
      await viewer
        .post(url)
        .send({ variables: [{ key: 'A', value: 'x' }] })
        .expect(403);
    });

    it('encrypts secrets, masks them, and only Admins and Owners can reveal them (audited)', async () => {
      const { owner, admin, qa, viewer, projectId, orgId } = await world();
      const env = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://s.test' })
          .expect(201)
      ).body;
      const secret = (
        await qa
          .post(`/api/v1/projects/${projectId}/variables`)
          .send({
            key: 'LOGIN_PASSWORD',
            value: 'S3cret!pass',
            isSecret: true,
            environmentId: env.id,
          })
          .expect(201)
      ).body;
      const plain = (
        await qa
          .post(`/api/v1/projects/${projectId}/variables`)
          .send({ key: 'USERNAME', value: 'qa-user' })
          .expect(201)
      ).body;
      expect(secret.value).toBeNull();
      expect(secret.hasValue).toBe(true);
      expect(plain.value).toBe('qa-user');

      // The database never holds the plain text.
      const row = await prisma.variable.findUniqueOrThrow({ where: { id: secret.id } });
      expect(row.value).not.toContain('S3cret');
      expect(row.value.startsWith('v1.')).toBe(true);

      for (const who of [qa, viewer]) {
        const list = await who.get(`/api/v1/projects/${projectId}/variables`).expect(200);
        expect(JSON.stringify(list.body)).not.toContain('S3cret');
      }
      await qa.post(`/api/v1/variables/${secret.id}/reveal`).expect(403);
      await viewer.post(`/api/v1/variables/${secret.id}/reveal`).expect(403);
      const shown = await admin.post(`/api/v1/variables/${secret.id}/reveal`).expect(200);
      expect(shown.body.value).toBe('S3cret!pass');
      await viewer
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({ key: 'X', value: '1' })
        .expect(403);

      // Renaming keeps the secret; showing it as plain text needs the value again.
      await qa.patch(`/api/v1/variables/${secret.id}`).send({ key: 'PASSWORD' }).expect(200);
      expect(
        (await owner.post(`/api/v1/variables/${secret.id}/reveal`).expect(200)).body.value,
      ).toBe('S3cret!pass');
      await qa.patch(`/api/v1/variables/${secret.id}`).send({ isSecret: false }).expect(422);
      await qa.patch(`/api/v1/variables/${plain.id}`).send({ isSecret: true }).expect(200);
      expect((await prisma.variable.findUniqueOrThrow({ where: { id: plain.id } })).value).not.toBe(
        'qa-user',
      );
      expect(
        (await admin.post(`/api/v1/variables/${plain.id}/reveal`).expect(200)).body.value,
      ).toBe('qa-user');

      // Duplicate keys in the same place are refused; the same key in another place is fine.
      await qa
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({ key: 'USERNAME', value: 'again' })
        .expect(409);
      await qa
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({ key: 'USERNAME', value: 'staging-user', environmentId: env.id })
        .expect(201);
      await qa
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({ key: 'bad key', value: '1' })
        .expect(422);

      // The audit log names the variable and never holds a value.
      const audit = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?limit=100`)
        .expect(200);
      const text = JSON.stringify(audit.body);
      expect(text).not.toContain('S3cret');
      expect(text).not.toContain('qa-user');
      expect(
        audit.body.items.some((e: { action: string }) => e.action === 'variable.revealed'),
      ).toBe(true);
    });

    it('stores an environment login encrypted, never returns the password, and keeps it out of the audit log', async () => {
      const { owner, qa, viewer, projectId, orgId } = await world();
      const env = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({
            name: 'Staging',
            baseUrl: 'https://s.test',
            username: 'qa@example.com',
            password: 'Pw!Login-9',
          })
          .expect(201)
      ).body;
      expect(env.username).toBe('qa@example.com');
      expect(env.hasPassword).toBe(true);
      expect(JSON.stringify(env)).not.toContain('Pw!Login-9');

      // Encrypted at rest.
      const row = await prisma.environment.findUniqueOrThrow({ where: { id: env.id } });
      expect(row.password).not.toContain('Pw!Login-9');
      expect(row.password!.startsWith('v1.')).toBe(true);

      for (const who of [qa, viewer]) {
        const list = await who.get(`/api/v1/projects/${projectId}/environments`).expect(200);
        expect(JSON.stringify(list.body)).not.toContain('Pw!Login-9');
        expect(list.body.items[0].hasPassword).toBe(true);
      }
      await viewer.patch(`/api/v1/environments/${env.id}`).send({ password: 'x' }).expect(403);

      // Editing other fields keeps the password; an empty one removes it; a new one replaces it.
      await qa.patch(`/api/v1/environments/${env.id}`).send({ name: 'Staging 2' }).expect(200);
      const kept = await prisma.environment.findUniqueOrThrow({ where: { id: env.id } });
      expect(kept.password).toBe(row.password);
      await qa.patch(`/api/v1/environments/${env.id}`).send({ password: 'New-Pw-1' }).expect(200);
      const changed = await prisma.environment.findUniqueOrThrow({ where: { id: env.id } });
      expect(changed.password).not.toBe(row.password);
      const cleared = (
        await qa
          .patch(`/api/v1/environments/${env.id}`)
          .send({ password: '', username: '' })
          .expect(200)
      ).body;
      expect(cleared.hasPassword).toBe(false);
      expect(cleared.username).toBeNull();

      // Existing-style environments (no login) still work.
      const plain = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Plain', baseUrl: 'https://p.test' })
          .expect(201)
      ).body;
      expect(plain).toMatchObject({ username: null, hasPassword: false });

      const audit = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?limit=100`)
        .expect(200);
      const text = JSON.stringify(audit.body);
      expect(text).not.toContain('Pw!Login-9');
      expect(text).not.toContain('New-Pw-1');
    });

    it('deleting an environment removes its variables', async () => {
      const { qa, projectId } = await world();
      const env = (
        await qa
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://s.test' })
          .expect(201)
      ).body;
      const v = (
        await qa
          .post(`/api/v1/projects/${projectId}/variables`)
          .send({ key: 'A', value: '1', environmentId: env.id })
          .expect(201)
      ).body;
      await qa.delete(`/api/v1/environments/${env.id}`).expect(204);
      expect(await prisma.variable.findUnique({ where: { id: v.id } })).toBeNull();
    });
  });

  describe('suites, tags and tests', () => {
    it('keeps suites flat, reorders them, and moves tests out when a suite is deleted', async () => {
      const { qa, viewer, projectId } = await world();
      const mk = async (name: string, parentId?: string) =>
        (await qa.post(`/api/v1/projects/${projectId}/suites`).send({ name, parentId }).expect(201))
          .body;
      const a = await mk('Checkout');
      // A parent is ignored: suites hold tests, never other suites.
      const b = await mk('Payments', a.id);
      const c = await mk('Cart');
      expect(b.parentId).toBeNull();
      await qa.patch(`/api/v1/suites/${c.id}`).send({ parentId: b.id }).expect(200);
      await qa
        .post(`/api/v1/projects/${projectId}/suites/reorder`)
        .send({ parentId: null, orderedIds: [c.id, b.id, a.id] })
        .expect(204);
      const t = await makeTest(qa, projectId, 'Pay by card', { suiteId: b.id });
      await qa.delete(`/api/v1/suites/${b.id}`).expect(204);
      const moved = (await qa.get(`/api/v1/tests/${t.id}`).expect(200)).body;
      expect(moved.suiteId).toBeNull();
      const suites = (await viewer.get(`/api/v1/projects/${projectId}/suites`).expect(200)).body
        .items;
      expect(suites.every((s: { parentId: string | null }) => s.parentId === null)).toBe(true);
      await viewer.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'x' }).expect(403);
    });

    it('gives every new project Smoke and Regression tags and a data table named after it', async () => {
      const { qa, projectId } = await world();
      const tags = (await qa.get(`/api/v1/projects/${projectId}/tags`).expect(200)).body.items;
      expect(tags.map((x: { name: string }) => x.name)).toEqual(
        expect.arrayContaining(['Smoke', 'Regression']),
      );
      const tables = (await qa.get(`/api/v1/projects/${projectId}/data-tables`).expect(200)).body
        .items;
      expect(tables).toHaveLength(1);
    });

    it('refuses duplicate suite and test case names, ignoring case and spaces', async () => {
      const { qa, projectId } = await world();
      const suites = `/api/v1/projects/${projectId}/suites`;
      const a = (await qa.post(suites).send({ name: 'Checkout' }).expect(201)).body;
      await qa.post(suites).send({ name: ' checkout ' }).expect(409);
      const b = (await qa.post(suites).send({ name: 'Cart' }).expect(201)).body;
      await qa.patch(`/api/v1/suites/${b.id}`).send({ name: 'CHECKOUT' }).expect(409);
      await qa.patch(`/api/v1/suites/${a.id}`).send({ name: 'CHECKOUT' }).expect(200);
      const t = await makeTest(qa, projectId, 'Pay by card');
      await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'pay  by CARD' })
        .expect(409);
      const u = await makeTest(qa, projectId, 'Pay by cash', { suiteId: a.id });
      await qa.patch(`/api/v1/tests/${u.id}`).send({ name: 'PAY BY CARD' }).expect(409);
      await qa.patch(`/api/v1/tests/${t.id}`).send({ name: 'Pay By Card' }).expect(200);
    });

    it('creates tests as version 1, searches, filters, tags and paginates', async () => {
      const { qa, viewer, projectId } = await world();
      const tag = (
        await qa.post(`/api/v1/projects/${projectId}/tags`).send({ name: 'checkout' }).expect(201)
      ).body;
      await qa.post(`/api/v1/projects/${projectId}/tags`).send({ name: 'Checkout' }).expect(409);
      // The ready-made Smoke tag counts too, whatever the capitalization.
      await qa.post(`/api/v1/projects/${projectId}/tags`).send({ name: 'smoke' }).expect(409);
      const t1 = await makeTest(qa, projectId, 'Login works', {
        tagIds: [tag.id],
        status: 'READY',
      });
      await makeTest(qa, projectId, 'Logout works', { description: 'ends the session' });
      await makeTest(qa, projectId, 'Search finds shoes');
      expect(t1.currentVersion).toBe(1);
      expect(t1.definition).toEqual({ schemaVersion: 5, steps: [] });
      const get = async (qs: string, who = viewer) =>
        (await who.get(`/api/v1/projects/${projectId}/tests${qs}`).expect(200)).body;
      expect((await get('?q=log')).items).toHaveLength(2);
      expect((await get('?q=SESSION')).items.map((x: { name: string }) => x.name)).toEqual([
        'Logout works',
      ]);
      expect((await get(`?tagId=${tag.id}`)).items).toHaveLength(1);
      expect((await get('?status=READY')).items).toHaveLength(1);
      expect((await get('?suiteId=none')).items).toHaveLength(3);
      const p1 = await get('?limit=2');
      expect(p1.items).toHaveLength(2);
      const p2 = await get(`?limit=2&cursor=${p1.nextCursor}`);
      expect(p2.items).toHaveLength(1);
      expect(p2.nextCursor).toBeNull();
      await qa
        .post(`/api/v1/projects/${projectId}/tags`)
        .send({ name: 'x', color: 'red' })
        .expect(422);
      await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Bad', tagIds: ['nope'] })
        .expect(404);
      await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'Bad', suiteId: 'nope' })
        .expect(404);
      await viewer.post(`/api/v1/projects/${projectId}/tests`).send({ name: 'x' }).expect(403);
      await qa.delete(`/api/v1/tags/${tag.id}`).expect(204);
      expect((await get('?q=Login')).items[0].tags).toEqual([]);
    });

    it('archives and unarchives, hiding archived tests by default', async () => {
      const { qa, viewer, projectId } = await world();
      const t = await makeTest(qa, projectId);
      await viewer.post(`/api/v1/tests/${t.id}/archive`).expect(403);
      await qa.post(`/api/v1/tests/${t.id}/archive`).expect(200);
      const list = async (qs = '') =>
        (await qa.get(`/api/v1/projects/${projectId}/tests${qs}`).expect(200)).body.items;
      expect(await list()).toHaveLength(0);
      expect(await list('?archived=only')).toHaveLength(1);
      expect(await list('?archived=include')).toHaveLength(1);
      await qa.post(`/api/v1/tests/${t.id}/unarchive`).expect(200);
      expect(await list()).toHaveLength(1);
    });

    it('deletes a test for good, with its history, for people who may write', async () => {
      const { qa, viewer, owner, orgId, projectId } = await world();
      const t = await makeTest(qa, projectId, 'Doomed');
      const keep = await makeTest(qa, projectId, 'Kept');
      await viewer.delete(`/api/v1/tests/${t.id}`).expect(403);
      await qa.delete(`/api/v1/tests/${t.id}`).expect(204);
      await qa.get(`/api/v1/tests/${t.id}`).expect(404);
      await qa.delete(`/api/v1/tests/${t.id}`).expect(404);
      const list = (
        await qa.get(`/api/v1/projects/${projectId}/tests?archived=include`).expect(200)
      ).body.items;
      expect(list.map((i: { id: string }) => i.id)).toEqual([keep.id]);
      const audit = await owner
        .get(`/api/v1/organizations/${orgId}/audit-events?limit=100`)
        .expect(200);
      expect(audit.body.items.some((e: { action: string }) => e.action === 'test.deleted')).toBe(
        true,
      );
      const a = await makeTest(qa, projectId, 'B1');
      const b = await makeTest(qa, projectId, 'B2');
      await viewer
        .post(`/api/v1/projects/${projectId}/tests/bulk`)
        .send({ testIds: [a.id, b.id], action: 'delete' })
        .expect(403);
      await qa
        .post(`/api/v1/projects/${projectId}/tests/bulk`)
        .send({ testIds: [a.id, b.id], action: 'delete' })
        .expect(200);
      await qa.get(`/api/v1/tests/${a.id}`).expect(404);
      await qa.get(`/api/v1/tests/${keep.id}`).expect(200);
    });

    it('deletes a test that has runs, results, a video and a trace', async () => {
      const { qa, projectId } = await world();
      const t = await makeTest(qa, projectId, 'Has history');
      const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: t.id } });
      const run = await prisma.run.create({
        data: { projectId, testCaseId: t.id, testVersionId: version.id, status: 'FAILED' },
      });
      const video = await prisma.artifact.create({
        data: {
          projectId,
          kind: 'video',
          runId: run.id,
          testCaseId: t.id,
          storageKey: `test/${run.id}/video.webm`,
          contentType: 'video/webm',
          bytes: 10,
        },
      });
      await prisma.runResult.create({
        data: { runId: run.id, status: 'FAILED', videoId: video.id },
      });
      // A double click sends two deletes at once: one wins, the other is "not found", never a 500.
      const codes = (
        await Promise.all([qa.delete(`/api/v1/tests/${t.id}`), qa.delete(`/api/v1/tests/${t.id}`)])
      )
        .map((r) => r.status)
        .sort();
      expect(codes).toEqual([204, 404]);
      expect(await prisma.run.count({ where: { testCaseId: t.id } })).toBe(0);
      expect(await prisma.artifact.count({ where: { id: video.id } })).toBe(0);
    });

    it('deleting a suite keeps its tests; only Admins and Owners delete projects', async () => {
      const { qa, admin, owner, viewer, projectId } = await world();
      const suite = (
        await qa.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'Folder' }).expect(201)
      ).body;
      const t = await makeTest(qa, projectId, 'Inside');
      await qa.patch(`/api/v1/tests/${t.id}`).send({ suiteId: suite.id }).expect(200);
      await viewer.delete(`/api/v1/suites/${suite.id}`).expect(403);
      await qa.delete(`/api/v1/suites/${suite.id}`).expect(204);
      expect((await qa.get(`/api/v1/tests/${t.id}`).expect(200)).body.suiteId).toBeNull();

      await qa.delete(`/api/v1/projects/${projectId}`).expect(403);
      await viewer.delete(`/api/v1/projects/${projectId}`).expect(403);
      await admin.delete(`/api/v1/projects/${projectId}`).expect(204);
      await owner.get(`/api/v1/projects/${projectId}`).expect(404);
      await owner.get(`/api/v1/tests/${t.id}`).expect(404);
    });

    it('runs bulk actions inside one project only', async () => {
      const { qa, owner, projectId } = await world();
      const suite = (
        await qa.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'S' }).expect(201)
      ).body;
      const tag = (
        await qa.post(`/api/v1/projects/${projectId}/tags`).send({ name: 'nightly' }).expect(201)
      ).body;
      const a = await makeTest(qa, projectId, 'A');
      const b = await makeTest(qa, projectId, 'B');
      const bulk = (body: object) => qa.post(`/api/v1/projects/${projectId}/tests/bulk`).send(body);
      expect(
        (await bulk({ testIds: [a.id, b.id], action: 'move', suiteId: suite.id }).expect(200)).body
          .updated,
      ).toBe(2);
      await bulk({ testIds: [a.id, b.id], action: 'addTag', tagId: tag.id }).expect(200);
      await bulk({ testIds: [a.id], action: 'setStatus', status: 'READY' }).expect(200);
      const got = (
        await qa
          .get(`/api/v1/projects/${projectId}/tests?tagId=${tag.id}&suiteId=${suite.id}`)
          .expect(200)
      ).body.items;
      expect(got).toHaveLength(2);
      await bulk({ testIds: [b.id], action: 'removeTag', tagId: tag.id }).expect(200);
      await bulk({ testIds: [b.id], action: 'archive' }).expect(200);
      await bulk({ testIds: [b.id], action: 'setStatus' }).expect(422);
      await bulk({ testIds: [], action: 'archive' }).expect(422);
      // A test from another project cannot be smuggled in.
      const other = (await owner.post('/api/v1/projects').send({ name: 'Other' }).expect(201)).body;
      const foreign = await makeTest(owner, other.id, 'Foreign');
      await bulk({ testIds: [a.id, foreign.id], action: 'archive' }).expect(404);
      expect((await qa.get(`/api/v1/tests/${a.id}`).expect(200)).body.archived).toBe(false);
    });

    it('reorders tests in a suite', async () => {
      const { qa, projectId } = await world();
      const a = await makeTest(qa, projectId, 'A');
      const b = await makeTest(qa, projectId, 'B');
      const c = await makeTest(qa, projectId, 'C');
      await qa
        .post(`/api/v1/projects/${projectId}/tests/reorder`)
        .send({ parentId: null, orderedIds: [c.id, a.id, b.id] })
        .expect(204);
      const names = (
        await qa.get(`/api/v1/projects/${projectId}/tests`).expect(200)
      ).body.items.map((t: { name: string }) => t.name);
      expect(names).toEqual(['C', 'A', 'B']);
    });
  });

  describe('versions', () => {
    it('every change adds a version, identical saves add nothing, and any version can be restored', async () => {
      const { qa, viewer, projectId } = await world();
      const t = await makeTest(qa, projectId);
      const save = (body: object) => qa.post(`/api/v1/tests/${t.id}/versions`).send(body);
      const v2 = (
        await save({ definition: def(click('s1')), note: 'First step', baseVersion: 1 }).expect(201)
      ).body;
      expect(v2).toMatchObject({
        changed: true,
        version: { version: 2, note: 'First step', createdByName: 'QA_ENGINEER' },
      });
      const same = (await save({ definition: def(click('s1')) }).expect(201)).body;
      expect(same.changed).toBe(false);
      expect(same.version.version).toBe(2);
      await save({ definition: def(click('s1'), click('s2', 'Pay')) }).expect(201);
      expect((await qa.get(`/api/v1/tests/${t.id}`).expect(200)).body.currentVersion).toBe(3);

      const history = (await viewer.get(`/api/v1/tests/${t.id}/versions`).expect(200)).body.items;
      expect(history.map((h: { version: number }) => h.version)).toEqual([3, 2, 1]);
      const old = (await viewer.get(`/api/v1/tests/${t.id}/versions/2`).expect(200)).body;
      expect(old.definition.steps).toHaveLength(1);
      await viewer.get(`/api/v1/tests/${t.id}/versions/99`).expect(404);
      await viewer.get(`/api/v1/tests/${t.id}/versions/abc`).expect(404);

      await viewer.post(`/api/v1/tests/${t.id}/versions/1/restore`).expect(403);
      const restored = (await qa.post(`/api/v1/tests/${t.id}/versions/1/restore`).expect(201)).body;
      expect(restored.version).toMatchObject({ version: 4, note: 'Restored from version 1' });
      const now = (await qa.get(`/api/v1/tests/${t.id}`).expect(200)).body;
      expect(now.definition.steps).toEqual([]);
      expect(
        (await qa.get(`/api/v1/tests/${t.id}/versions/3`).expect(200)).body.definition.steps,
      ).toHaveLength(2); // history is untouched
      expect((await qa.get(`/api/v1/tests/${t.id}/versions`).expect(200)).body.items).toHaveLength(
        4,
      );
    });

    it('refuses a stale save, bad steps and duplicate step ids', async () => {
      const { qa, projectId } = await world();
      const t = await makeTest(qa, projectId);
      const save = (body: object) => qa.post(`/api/v1/tests/${t.id}/versions`).send(body);
      await save({ definition: def(click('s1')), baseVersion: 1 }).expect(201);
      const stale = await save({
        definition: def(click('s1'), click('s2')),
        baseVersion: 1,
      }).expect(409);
      expect(stale.body.error.message).toMatch(/Reload/);
      await save({ definition: def({ id: 'x', type: 'teleport' }) }).expect(422);
      await save({ definition: def(click('dup'), click('dup')) }).expect(422);
      await save({
        definition: {
          schemaVersion: 1,
          steps: [{ id: 'n', type: 'click', target: { locators: [] } }],
        },
      }).expect(422);
    });

    it('two saves at the same moment: one wins, one gets a conflict, no duplicate versions', async () => {
      const { qa, projectId } = await world();
      const t = await makeTest(qa, projectId);
      const results = await Promise.all(
        ['a', 'b', 'c'].map((id) =>
          qa
            .post(`/api/v1/tests/${t.id}/versions`)
            .send({ definition: def(click(id)), baseVersion: 1 }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(2);
      expect(await prisma.testVersion.count({ where: { testCaseId: t.id } })).toBe(2);
    });

    it('refuses a test saved by a newer format, with a clear message', async () => {
      const { qa, projectId } = await world();
      const t = await makeTest(qa, projectId);
      await prisma.testVersion.update({
        where: { testCaseId_version: { testCaseId: t.id, version: 1 } },
        data: { definition: { schemaVersion: 99, steps: [] } },
      });
      const res = await qa.get(`/api/v1/tests/${t.id}`).expect(422);
      expect(res.body.error.message).toMatch(/newer FlowTest/);
    });
  });

  describe('tenant isolation', () => {
    it("nobody can see or change another organization's projects, tests or secrets, even by ID", async () => {
      const { owner } = await world();
      const orgB = await prisma.organization.create({
        data: { name: 'Other Co', slug: 'other-co' },
      });
      const project = await prisma.project.create({
        data: { organizationId: orgB.id, name: 'Secret project' },
      });
      const env = await prisma.environment.create({
        data: { projectId: project.id, name: 'Prod', baseUrl: 'https://p.test', isDefault: true },
      });
      const secretBox = new SecretBox(Buffer.alloc(32, 1));
      const variable = await prisma.variable.create({
        data: {
          projectId: project.id,
          environmentId: env.id,
          key: 'PW',
          value: secretBox.encrypt('x'),
          isSecret: true,
        },
      });
      const suite = await prisma.testSuite.create({ data: { projectId: project.id, name: 'S' } });
      const tag = await prisma.tag.create({ data: { projectId: project.id, name: 't' } });
      const test = await prisma.testCase.create({ data: { projectId: project.id, name: 'T' } });
      await prisma.testVersion.create({
        data: {
          testCaseId: test.id,
          version: 1,
          schemaVersion: 1,
          definition: { schemaVersion: 1, steps: [] },
        },
      });

      const list = await owner.get('/api/v1/projects?status=all').expect(200);
      expect(list.body.items.map((p: { name: string }) => p.name)).toEqual(['Shop']);
      const calls: [string, string, object?][] = [
        ['get', `/api/v1/projects/${project.id}`],
        ['patch', `/api/v1/projects/${project.id}`, { name: 'Mine' }],
        ['post', `/api/v1/projects/${project.id}/archive`],
        ['get', `/api/v1/projects/${project.id}/environments`],
        [
          'post',
          `/api/v1/projects/${project.id}/environments`,
          { name: 'x', baseUrl: 'https://x.test' },
        ],
        ['patch', `/api/v1/environments/${env.id}`, { name: 'x' }],
        ['delete', `/api/v1/environments/${env.id}`],
        ['get', `/api/v1/projects/${project.id}/variables`],
        ['post', `/api/v1/projects/${project.id}/variables`, { key: 'A', value: '1' }],
        ['patch', `/api/v1/variables/${variable.id}`, { value: 'x' }],
        ['delete', `/api/v1/variables/${variable.id}`],
        ['post', `/api/v1/variables/${variable.id}/reveal`],
        ['get', `/api/v1/projects/${project.id}/suites`],
        ['post', `/api/v1/projects/${project.id}/suites`, { name: 'x' }],
        ['patch', `/api/v1/suites/${suite.id}`, { name: 'x' }],
        ['delete', `/api/v1/suites/${suite.id}`],
        ['get', `/api/v1/projects/${project.id}/tags`],
        ['delete', `/api/v1/tags/${tag.id}`],
        ['get', `/api/v1/projects/${project.id}/tests`],
        ['post', `/api/v1/projects/${project.id}/tests`, { name: 'x' }],
        [
          'post',
          `/api/v1/projects/${project.id}/tests/bulk`,
          { testIds: [test.id], action: 'archive' },
        ],
        ['get', `/api/v1/tests/${test.id}`],
        ['patch', `/api/v1/tests/${test.id}`, { name: 'x' }],
        ['post', `/api/v1/tests/${test.id}/archive`],
        ['get', `/api/v1/tests/${test.id}/versions`],
        ['get', `/api/v1/tests/${test.id}/versions/1`],
        ['post', `/api/v1/tests/${test.id}/versions`, { definition: def() }],
        ['post', `/api/v1/tests/${test.id}/versions/1/restore`],
      ];
      for (const [method, url, body] of calls) {
        const req = (owner as unknown as Record<string, (u: string) => request.Test>)[method]!(url);
        const res = await (body ? req.send(body) : req);
        expect(res.status, `${method} ${url}`).toBe(404);
      }
      expect((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).name).toBe(
        'Secret project',
      );
      expect(await prisma.testVersion.count({ where: { testCaseId: test.id } })).toBe(1);
    });

    it('requires a session', async () => {
      await request(http()).get('/api/v1/projects').expect(401);
    });
  });
});
