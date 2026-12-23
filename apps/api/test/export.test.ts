import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { unzipSync, strFromU8 } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';

const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
const def = (steps: object[], extra: object = {}) => ({ schemaVersion: 1, steps, ...extra });
const goto = (id: string) => ({ id, type: 'navigate' as const, url: '{{baseUrl}}/login' });
const useGroup = (id: string, stepGroupId: string) => ({
  id,
  type: 'useStepGroup' as const,
  stepGroupId,
});

describe.skipIf(!hasDb)('step groups, data tables and export (needs DATABASE_URL)', () => {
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
  async function addMember(owner: Agent, orgId: string, role: string) {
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
    const qa = await addMember(owner, orgId, 'QA_ENGINEER');
    const viewer = await addMember(owner, orgId, 'VIEWER');
    const projectId = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body
      .id as string;
    return { orgId, owner, qa, viewer, projectId };
  }
  const makeGroup = async (a: Agent, projectId: string, name: string, steps: object[] = []) =>
    (
      await a
        .post(`/api/v1/projects/${projectId}/step-groups`)
        .send({ name, definition: def(steps) })
        .expect(201)
    ).body;
  const makeTest = async (a: Agent, projectId: string, name: string, definition: object) =>
    (await a.post(`/api/v1/projects/${projectId}/tests`).send({ name, definition }).expect(201))
      .body;
  const unzip = (buf: Buffer) =>
    Object.fromEntries(
      Object.entries(unzipSync(new Uint8Array(buf))).map(([k, v]) => [k, strFromU8(v)]),
    );
  const binary = (res: request.Response, done: (b: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => done(Buffer.concat(chunks)));
  };

  describe('step groups', () => {
    it('are versioned like tests, roles apply, and names are unique per project', async () => {
      const { qa, viewer, projectId } = await world();
      const g = await makeGroup(qa, projectId, 'Sign in', [goto('s1')]);
      expect(g).toMatchObject({
        name: 'Sign in',
        currentVersion: 1,
        stepCount: 1,
        archived: false,
      });
      await qa
        .post(`/api/v1/projects/${projectId}/step-groups`)
        .send({ name: 'Sign in' })
        .expect(409);
      await viewer
        .post(`/api/v1/projects/${projectId}/step-groups`)
        .send({ name: 'x' })
        .expect(403);
      await viewer.get(`/api/v1/step-groups/${g.id}`).expect(200);

      const save = (body: object) => qa.post(`/api/v1/step-groups/${g.id}/versions`).send(body);
      expect((await save({ definition: def([goto('s1')]) }).expect(201)).body.changed).toBe(false);
      const v2 = (
        await save({ definition: def([goto('s1'), goto('s2')]), baseVersion: 1 }).expect(201)
      ).body;
      expect(v2).toMatchObject({ changed: true, version: { version: 2 } });
      await save({ definition: def([]), baseVersion: 1 }).expect(409); // stale
      const restored = await qa.post(`/api/v1/step-groups/${g.id}/versions/1/restore`).expect(201);
      expect(restored.body.version.version).toBe(3);
      const list = (await viewer.get(`/api/v1/step-groups/${g.id}/versions`).expect(200)).body
        .items;
      expect(list.map((v: { version: number }) => v.version)).toEqual([3, 2, 1]);

      await qa.post(`/api/v1/step-groups/${g.id}/archive`).expect(200);
      const active = (await qa.get(`/api/v1/projects/${projectId}/step-groups`).expect(200)).body;
      expect(active.items).toHaveLength(0);
      const all = (await qa.get(`/api/v1/projects/${projectId}/step-groups?archived=only`)).body;
      expect(all.items).toHaveLength(1);
    });

    it('refuse a group that runs itself, directly or through another group', async () => {
      const { qa, projectId } = await world();
      const a = await makeGroup(qa, projectId, 'A');
      const b = await makeGroup(qa, projectId, 'B', [useGroup('b1', a.id)]);
      const direct = await qa
        .post(`/api/v1/step-groups/${a.id}/versions`)
        .send({ definition: def([useGroup('x', a.id)]) });
      expect(direct.status).toBe(422);
      expect(direct.body.message ?? direct.text).toMatch(/run itself/);
      const indirect = await qa
        .post(`/api/v1/step-groups/${a.id}/versions`)
        .send({ definition: def([useGroup('x', b.id)]) });
      expect(indirect.status).toBe(422);
    });

    it('can be deleted, but not while a test or another group still uses them', async () => {
      const { qa, viewer, projectId } = await world();
      const g = await makeGroup(qa, projectId, 'Sign in', [goto('s1')]);
      const outer = await makeGroup(qa, projectId, 'Outer', [useGroup('o1', g.id)]);
      const test = await makeTest(qa, projectId, 'Checkout', def([useGroup('u1', g.id)]));
      await viewer.delete(`/api/v1/step-groups/${g.id}`).expect(403);
      const blocked = await qa.delete(`/api/v1/step-groups/${g.id}`);
      expect(blocked.status).toBe(409);
      expect(blocked.body.message ?? blocked.text).toMatch(/Checkout/);
      expect(blocked.body.message ?? blocked.text).toMatch(/Outer/);
      // Take the group out of both users, then it can go.
      await qa
        .post(`/api/v1/tests/${test.id}/versions`)
        .send({ definition: def([goto('t1')]), baseVersion: test.currentVersion })
        .expect(201);
      await qa
        .post(`/api/v1/step-groups/${outer.id}/versions`)
        .send({ definition: def([goto('o2')]), baseVersion: 1 })
        .expect(201);
      await qa.delete(`/api/v1/step-groups/${g.id}`).expect(204);
      await qa.get(`/api/v1/step-groups/${g.id}`).expect(404);
    });

    it('cannot be used by a test from another project', async () => {
      const { qa, projectId } = await world();
      const other = (await qa.post('/api/v1/projects').send({ name: 'Other' }).expect(201)).body.id;
      const g = await makeGroup(qa, other, 'Elsewhere');
      await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'T', definition: def([useGroup('u', g.id)]) })
        .expect(404);
    });
  });

  describe('data tables', () => {
    it('validate columns and rows, and fill missing cells', async () => {
      const { qa, viewer, projectId } = await world();
      const url = `/api/v1/projects/${projectId}/data-tables`;
      await qa
        .post(url)
        .send({ name: 'T', columns: ['a', 'a'], rows: [] })
        .expect(422);
      await qa
        .post(url)
        .send({ name: 'T', columns: ['1bad'], rows: [] })
        .expect(422);
      await qa.post(url).send({ name: 'T', columns: [], rows: [] }).expect(422);
      await viewer
        .post(url)
        .send({ name: 'T', columns: ['a'], rows: [] })
        .expect(403);
      const t = (
        await qa
          .post(url)
          .send({
            name: 'Logins',
            columns: ['email', 'ok'],
            rows: [{ email: 'a@x.test', extra: 'dropped' }],
          })
          .expect(201)
      ).body;
      expect(t.rows).toEqual([{ email: 'a@x.test', ok: '' }]);
      await qa
        .post(url)
        .send({ name: 'Logins', columns: ['a'], rows: [] })
        .expect(409);
      const changed = (
        await qa
          .patch(`/api/v1/data-tables/${t.id}`)
          .send({ columns: ['email'] })
          .expect(200)
      ).body;
      expect(changed.rows).toEqual([{ email: 'a@x.test' }]);
      expect((await viewer.get(url).expect(200)).body.items[0]).toMatchObject({
        name: 'Logins',
        rowCount: 1,
      });
      await qa.delete(`/api/v1/data-tables/${t.id}`).expect(204);
      await viewer.get(`/api/v1/data-tables/${t.id}`).expect(404);
    });

    it('can only be linked to a test of the same project', async () => {
      const { qa, projectId } = await world();
      await qa
        .post(`/api/v1/projects/${projectId}/tests`)
        .send({ name: 'T', definition: def([], { dataTableId: 'nope' }) })
        .expect(404);
    });
  });

  describe('export', () => {
    async function seed() {
      const w = await world();
      const { owner, qa, projectId } = w;
      const env = (
        await owner
          .post(`/api/v1/projects/${projectId}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://staging.shop.test', isDefault: true })
          .expect(201)
      ).body;
      await owner
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({ key: 'email', value: 'qa@shop.test', isSecret: false })
        .expect(201);
      await owner
        .post(`/api/v1/projects/${projectId}/variables`)
        .send({
          key: 'PASSWORD',
          value: 'hunter2-super-secret',
          isSecret: true,
          environmentId: env.id,
        })
        .expect(201);
      const group = await makeGroup(qa, projectId, 'Sign in', [
        goto('g1'),
        { id: 'g2', type: 'fill', target: label('Email'), value: '{{email}}' },
        { id: 'g3', type: 'fill', target: label('Password'), value: '{{PASSWORD}}' },
      ]);
      const table = (
        await qa
          .post(`/api/v1/projects/${projectId}/data-tables`)
          .send({ name: 'Greetings', columns: ['who'], rows: [{ who: 'Ann' }, { who: 'Bo' }] })
          .expect(201)
      ).body;
      const suite = (
        await qa.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'Accounts' }).expect(201)
      ).body;
      const t1 = await makeTest(
        qa,
        projectId,
        'Sign in works',
        def([
          useGroup('a1', group.id),
          { id: 'a2', type: 'assertUrl', url: '/home', match: 'contains' },
        ]),
      );
      const t2 = await makeTest(
        qa,
        projectId,
        'Greets people',
        def(
          [
            useGroup('b1', group.id),
            {
              id: 'b2',
              type: 'assertText',
              target: label('Hello'),
              text: 'Hello {{who}} {{nobody}}',
              match: 'contains',
            },
          ],
          { dataTableId: table.id },
        ),
      );
      await qa.patch(`/api/v1/tests/${t1.id}`).send({ suiteId: suite.id }).expect(200);
      await qa.patch(`/api/v1/tests/${t2.id}`).send({ suiteId: suite.id }).expect(200);
      return { ...w, env, group, table, suite, t1, t2 };
    }

    it('previews a test as files, never including secret values', async () => {
      const { viewer, t2 } = await seed();
      const res = (await viewer.post(`/api/v1/tests/${t2.id}/export/preview`).send({}).expect(200))
        .body;
      const paths = res.files.map((f: { path: string }) => f.path);
      expect(paths).toEqual(
        expect.arrayContaining([
          'package.json',
          'playwright.config.ts',
          '.env.example',
          'support/flowtest.ts',
          'support/step-groups.ts',
          'tests/greets-people.spec.ts',
        ]),
      );
      const all = res.files.map((f: { content: string }) => f.content).join('\n');
      expect(all).not.toContain('hunter2-super-secret');
      expect(all).toContain("process.env['PASSWORD']");
      expect(all).toContain('https://staging.shop.test');
      const spec = res.files.find((f: { path: string }) =>
        f.path.endsWith('greets-people.spec.ts'),
      );
      expect(spec.content).toContain("{ who: 'Ann' }");
      expect(res.warnings.join(' ')).toMatch(/\{\{nobody\}\}/);
      expect(res.warnings.join(' ')).toMatch(/PASSWORD/);
    });

    it('downloads a suite as a zip with its tests, and records an audit event', async () => {
      const { viewer, owner, suite, orgId } = await seed();
      let body: Buffer = Buffer.alloc(0);
      const res = await viewer
        .post(`/api/v1/suites/${suite.id}/export`)
        .send({})
        .buffer(true)
        .parse((r, cb) => binary(r, (b) => ((body = b), cb(null, b))))
        .expect(200);
      expect(res.headers['content-type']).toMatch(/application\/zip/);
      expect(res.headers['content-disposition']).toContain('accounts.zip');
      const files = unzip(body);
      expect(Object.keys(files)).toEqual(
        expect.arrayContaining(['tests/sign-in-works.spec.ts', 'tests/greets-people.spec.ts']),
      );
      const events = (await owner.get(`/api/v1/organizations/${orgId}/audit-events`).expect(200))
        .body.items as { action: string }[];
      expect(events.some((e) => e.action === 'export.created')).toBe(true);
    });

    it('explains what to fix when a group, table or row is gone', async () => {
      const { qa, t2, table, projectId } = await seed();
      await qa.delete(`/api/v1/data-tables/${table.id}?force=true`).expect(204);
      const r = await qa.post(`/api/v1/tests/${t2.id}/export/preview`).send({});
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).toMatch(/data table that no longer exists/);
      const empty = await qa
        .post(
          `/api/v1/suites/${(await qa.post(`/api/v1/projects/${projectId}/suites`).send({ name: 'Empty' })).body.id}/export/preview`,
        )
        .send({});
      expect(empty.status).toBe(422);
      expect(JSON.stringify(empty.body)).toMatch(/no tests/);
    });

    it('works without any environment (placeholder address and a warning) and on an archived project', async () => {
      const { owner, qa, projectId } = await world();
      const t = await makeTest(qa, projectId, 'Plain', def([goto('p1')]));
      await owner.post(`/api/v1/projects/${projectId}/archive`).expect(200);
      const res = (await owner.post(`/api/v1/tests/${t.id}/export/preview`).send({}).expect(200))
        .body;
      expect(res.warnings.join(' ')).toMatch(/no environment/);
    });

    it('shows which tests use a table and protects it from being deleted', async () => {
      const { qa, projectId, table, t2 } = await seed();
      const list = (await qa.get(`/api/v1/projects/${projectId}/data-tables`).expect(200)).body;
      expect(list.items[0].usedBy).toEqual([{ id: t2.id, name: 'Greets people', archived: false }]);
      const refused = await qa.delete(`/api/v1/data-tables/${table.id}`).expect(409);
      expect(JSON.stringify(refused.body)).toContain('Greets people');
      await qa.get(`/api/v1/data-tables/${table.id}`).expect(200);
      // Only the newest version counts: once the test lets go of the table, it can be deleted.
      const cur = (await qa.get(`/api/v1/tests/${t2.id}`).expect(200)).body;
      const { dataTableId: _gone, ...free } = cur.definition;
      void _gone;
      await qa
        .post(`/api/v1/tests/${t2.id}/versions`)
        .send({ definition: free, baseVersion: cur.currentVersion })
        .expect((r) => expect(r.status).toBeLessThan(300));
      const one = (await qa.get(`/api/v1/data-tables/${table.id}`).expect(200)).body;
      expect(one.usedBy).toEqual([]);
      await qa.delete(`/api/v1/data-tables/${table.id}`).expect(204);
    });

    it('deletes a table in use when forced, and keeps the table when only the test goes', async () => {
      const { qa, projectId, table, t2 } = await seed();
      await qa.delete(`/api/v1/tests/${t2.id}`).expect(204);
      await qa.get(`/api/v1/data-tables/${table.id}`).expect(200);
      const again = await makeTest(qa, projectId, 'Again', def([], { dataTableId: table.id }));
      await qa.delete(`/api/v1/data-tables/${table.id}?force=true`).expect(204);
      const kept = (await qa.get(`/api/v1/tests/${again.id}`).expect(200)).body;
      expect(kept.definition.dataTableId).toBe(table.id);
    });

    it('exports only the chosen rows, with their numbers from the table', async () => {
      const { qa, projectId, t1 } = await seed();
      const table = (
        await qa
          .post(`/api/v1/projects/${projectId}/data-tables`)
          .send({
            name: 'Cases',
            columns: ['Case', 'Email'],
            rows: [
              { Case: 'TC-1', Email: 'one@x.test' },
              { Case: 'TC-2', Email: 'two@x.test' },
            ],
          })
          .expect(201)
      ).body;
      const cur = (await qa.get(`/api/v1/tests/${t1.id}`).expect(200)).body;
      const save = (dataRows: object, baseVersion: number) =>
        qa.post(`/api/v1/tests/${t1.id}/versions`).send({
          definition: { ...cur.definition, dataTableId: table.id, dataRows },
          baseVersion,
        });
      const wrong = await save({ kind: 'match', column: 'Nope', value: 'x' }, cur.currentVersion);
      expect(wrong.status).toBe(422);
      expect(JSON.stringify(wrong.body)).toContain('Nope');
      const ok = await save({ kind: 'match', column: 'Case', value: 'TC-2' }, cur.currentVersion);
      expect(ok.status).toBeLessThan(300);
      const files = (await qa.post(`/api/v1/tests/${t1.id}/export/preview`).send({}).expect(200))
        .body.files as { path: string; content: string }[];
      const spec = files.find((f) => f.path.endsWith('.spec.ts'))!.content;
      expect(spec).toContain('two@x.test');
      expect(spec).not.toContain('one@x.test');
      expect(spec).toContain('const rowNumbers = [2];');
      const none = await save({ kind: 'number', number: 9 }, cur.currentVersion + 1);
      expect(none.status).toBeLessThan(300);
      const res = await qa.post(`/api/v1/tests/${t1.id}/export/preview`).send({}).expect(422);
      expect(JSON.stringify(res.body)).toContain('row 9');
    });

    it("does not export another organization's tests", async () => {
      const { owner } = await world();
      const orgB = await prisma.organization.create({ data: { name: 'Other', slug: 'other-co' } });
      const project = await prisma.project.create({
        data: { organizationId: orgB.id, name: 'Secret project' },
      });
      const test = await prisma.testCase.create({ data: { projectId: project.id, name: 'T' } });
      const suite = await prisma.testSuite.create({ data: { projectId: project.id, name: 'S' } });
      const group = await prisma.stepGroup.create({ data: { projectId: project.id, name: 'G' } });
      const table = await prisma.dataTable.create({
        data: { projectId: project.id, name: 'D', columns: ['a'], rows: [] },
      });
      const calls: [string, string, object?][] = [
        ['post', `/api/v1/tests/${test.id}/export`, {}],
        ['post', `/api/v1/tests/${test.id}/export/preview`, {}],
        ['post', `/api/v1/suites/${suite.id}/export`, {}],
        ['post', `/api/v1/suites/${suite.id}/export/preview`, {}],
        ['get', `/api/v1/projects/${project.id}/step-groups`],
        ['post', `/api/v1/projects/${project.id}/step-groups`, { name: 'x' }],
        ['get', `/api/v1/step-groups/${group.id}`],
        ['patch', `/api/v1/step-groups/${group.id}`, { name: 'x' }],
        ['post', `/api/v1/step-groups/${group.id}/archive`],
        ['get', `/api/v1/step-groups/${group.id}/versions`],
        ['get', `/api/v1/projects/${project.id}/data-tables`],
        [
          'post',
          `/api/v1/projects/${project.id}/data-tables`,
          { name: 'x', columns: ['a'], rows: [] },
        ],
        ['get', `/api/v1/data-tables/${table.id}`],
        ['patch', `/api/v1/data-tables/${table.id}`, { name: 'x' }],
        ['delete', `/api/v1/data-tables/${table.id}`],
      ];
      for (const [method, url, body] of calls) {
        const req = (owner as unknown as Record<string, (u: string) => request.Test>)[method]!(url);
        const res = await (body ? req.send(body) : req);
        expect(res.status, `${method} ${url}`).toBe(404);
      }
    });
  });
});
