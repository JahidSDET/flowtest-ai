import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { SecretBox } from '@flowtest/server-kit';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { rotateKeys } from '../src/cli/rotate.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const key = (n: number) => Buffer.alloc(32, n);

const step = (id: string, extra: object = {}) => ({
  id,
  type: 'click' as const,
  target: { locators: [{ kind: 'role' as const, value: 'button', name: 'Sign in' }] },
  ...extra,
});
const def = (...steps: object[]) => ({ schemaVersion: 1, steps });

describe('SecretBox key rotation', () => {
  it('reads values written with the previous key and writes with the current one', () => {
    const old = new SecretBox(key(1), 1);
    const blob = old.encrypt('hunter2');
    const next = new SecretBox(key(2), 2).addReadKey(key(1), 1);
    expect(next.decrypt(blob)).toBe('hunter2');
    expect(SecretBox.versionOf(blob)).toBe(1);
    const moved = next.reencrypt(blob);
    expect(SecretBox.versionOf(moved)).toBe(2);
    expect(moved).not.toContain('hunter2');
    // Once the old key is removed, only the moved value can still be read.
    const final = new SecretBox(key(2), 2);
    expect(final.decrypt(moved)).toBe('hunter2');
    expect(() => final.decrypt(blob)).toThrow(/key this install does not have/);
  });

  it('reads the key settings from the environment', () => {
    const box = SecretBox.fromEnv({
      NODE_ENV: 'production',
      ENCRYPTION_KEY: key(2).toString('base64'),
      ENCRYPTION_KEY_VERSION: '2',
      ENCRYPTION_KEY_PREVIOUS: key(1).toString('base64'),
    });
    expect(box.currentVersion).toBe(2);
    expect(box.decrypt(new SecretBox(key(1), 1).encrypt('x'))).toBe('x');
    expect(() =>
      SecretBox.fromEnv({
        NODE_ENV: 'production',
        ENCRYPTION_KEY: key(2).toString('base64'),
        ENCRYPTION_KEY_VERSION: '2',
        ENCRYPTION_KEY_PREVIOUS: key(1).toString('base64'),
        ENCRYPTION_KEY_PREVIOUS_VERSION: '2',
      }),
    ).toThrow(/different from ENCRYPTION_KEY_VERSION/);
  });

  it('only the plain-text recognises encrypted values', () => {
    expect(SecretBox.versionOf('plain value')).toBeNull();
    expect(SecretBox.versionOf('')).toBeNull();
  });
});

describe.skipIf(!hasDb)(
  'dashboard, search, admin and tenant isolation (needs DATABASE_URL)',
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
      return { orgId, owner, admin, qa, viewer };
    }
    const project = async (a: ReturnType<typeof request.agent>, name: string) =>
      (await a.post('/api/v1/projects').send({ name }).expect(201)).body.id as string;

    describe('dashboard', () => {
      it('shows project cards with counts and the latest saved changes', async () => {
        const { qa, viewer } = await world();
        const empty = await viewer.get('/api/v1/dashboard').expect(200);
        expect(empty.body.projects).toEqual([]);
        expect(empty.body.totals).toMatchObject({ projects: 0, tests: 0 });

        const shop = await project(qa, 'Shop');
        await project(qa, 'Blog');
        const t = (
          await qa
            .post(`/api/v1/projects/${shop}/tests`)
            .send({ name: 'Login works', definition: def(step('a')) })
            .expect(201)
        ).body;
        await qa.post(`/api/v1/projects/${shop}/suites`).send({ name: 'Smoke' }).expect(201);
        await qa
          .post(`/api/v1/tests/${t.id}/versions`)
          .send({ definition: def(step('a'), step('b')) })
          .expect(201);

        const res = await viewer.get('/api/v1/dashboard').expect(200);
        const card = res.body.projects.find((p: { name: string }) => p.name === 'Shop');
        expect(card).toMatchObject({ testCount: 1, suiteCount: 1, lastRunStatus: null });
        expect(res.body.projects[0].name).toBe('Shop'); // most recent activity first
        expect(res.body.totals.projects).toBe(2);
        expect(res.body.recentChanges[0]).toMatchObject({
          testName: 'Login works',
          projectName: 'Shop',
          version: 2,
          authorName: 'QA_ENGINEER',
        });
        // New for the redesigned dashboard: real aggregates, no invented numbers.
        expect(res.body.totals).toMatchObject({ failedLast7Days: 0, runsLast7Days: 0 });
        expect(res.body.runsByDay).toHaveLength(7);
        expect(res.body.recentRuns).toEqual([]);
      });
    });

    describe('request hardening', () => {
      it('refuses a data-changing request that comes from another website, even with a valid session', async () => {
        const { qa } = await world();
        const res = await qa
          .post('/api/v1/projects')
          .set('Origin', 'https://evil.example')
          .send({ name: 'Forged' })
          .expect(403);
        expect(res.body.error.message).toMatch(/another website/);
        const list = await qa.get('/api/v1/projects').expect(200);
        expect(JSON.stringify(list.body)).not.toContain('Forged');
        // The same call from the install's own address works.
        await qa.post('/api/v1/projects').set('Origin', ORIGIN).send({ name: 'Real' }).expect(201);
      });

      it('sends hardening headers and keeps API answers out of caches', async () => {
        const { qa } = await world();
        const res = await qa.get('/api/v1/dashboard').expect(200);
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['cache-control']).toBe('no-store');
      });

      it('never lets an environment point at the cloud metadata service', async () => {
        const { qa } = await world();
        const p = await project(qa, 'Shop');
        for (const baseUrl of [
          'http://169.254.169.254/latest/meta-data',
          'http://metadata.google.internal',
          'http://user:secret@example.com',
        ]) {
          const res = await qa
            .post(`/api/v1/projects/${p}/environments`)
            .send({ name: 'Bad', baseUrl })
            .expect(422);
          expect(res.body.error.message.length).toBeGreaterThan(10);
        }
        await qa
          .post(`/api/v1/projects/${p}/environments`)
          .send({ name: 'Staging', baseUrl: 'https://staging.example.com' })
          .expect(201);
        // Changing an existing environment is checked too.
        const envs = await qa.get(`/api/v1/projects/${p}/environments`).expect(200);
        await qa
          .patch(`/api/v1/environments/${envs.body.items[0].id}`)
          .send({ baseUrl: 'http://169.254.169.254' })
          .expect(422);
      });

      it('rate limits search and answers in plain words', async () => {
        const { viewer } = await world();
        let last = 200;
        for (let i = 0; i < 125 && last === 200; i++) {
          last = (await viewer.get('/api/v1/search').query({ q: 'a' })).status;
        }
        expect(last).toBe(429);
      });
    });

    describe('search', () => {
      it('finds projects, tests and step groups by name, ignores archived ones, and needs a query', async () => {
        const { qa, admin, viewer } = await world();
        const shop = await project(qa, 'Shop');
        await qa
          .post(`/api/v1/projects/${shop}/tests`)
          .send({ name: 'Checkout as guest' })
          .expect(201);
        const archived = (
          await qa
            .post(`/api/v1/projects/${shop}/tests`)
            .send({ name: 'Checkout old flow' })
            .expect(201)
        ).body;
        await qa.post(`/api/v1/tests/${archived.id}/archive`).expect(200);
        await qa
          .post(`/api/v1/projects/${shop}/step-groups`)
          .send({ name: 'Checkout steps', definition: def(step('s')) })
          .expect(201);

        const res = await viewer.get('/api/v1/search?q=checkout').expect(200);
        expect(
          res.body.items.map((i: { kind: string; title: string }) => [i.kind, i.title]),
        ).toEqual([
          ['test', 'Checkout as guest'],
          ['step_group', 'Checkout steps'],
        ]);
        expect((await viewer.get('/api/v1/search?q=sho').expect(200)).body.items[0]).toMatchObject({
          kind: 'project',
          title: 'Shop',
          projectId: shop,
        });
        await viewer.get('/api/v1/search?q=').expect(422);
        await viewer.get('/api/v1/search').expect(422);
        await admin.post(`/api/v1/projects/${shop}/archive`).expect(200);
        expect((await viewer.get('/api/v1/search?q=checkout').expect(200)).body.items).toEqual([]);
      });
    });

    describe('system health', () => {
      it('is for Admins and Owners and reports the parts of the install without secrets', async () => {
        const { owner, admin, qa, viewer } = await world();
        await qa.get('/api/v1/admin/health').expect(403);
        await viewer.get('/api/v1/admin/health').expect(403);
        await request(http()).get('/api/v1/admin/health').expect(401);
        for (const a of [owner, admin]) {
          const res = await a.get('/api/v1/admin/health').expect(200);
          expect(res.body.database.status).toBe('ok');
          expect(res.body.database.appliedMigrations).toBeGreaterThan(0);
          expect(res.body.database.pendingMigrations).toBe(0);
          expect(res.body.storage).toMatchObject({ driver: 'local', writable: true });
          expect(res.body.encryption).toMatchObject({ keyVersion: 1, valuesOnOlderKey: 0 });
          expect(res.body.license.status).toBe('not_set');
          expect(JSON.stringify(res.body)).not.toMatch(/password|secret|ENCRYPTION_KEY/i);
        }
      });

      it('shows when the last backup finished, and flags one that is too old', async () => {
        const { owner } = await world();
        const dir = path.resolve(process.env.STORAGE_PATH ?? './data/storage');
        const file = path.join(dir, '.backup-status.json');
        await mkdir(dir, { recursive: true });
        try {
          await rm(file, { force: true });
          const none = await owner.get('/api/v1/admin/health').expect(200);
          expect(none.body.backup).toEqual({
            status: 'unknown',
            lastBackupAt: null,
            sizeBytes: null,
          });

          const recent = new Date(Date.now() - 3_600_000).toISOString();
          await writeFile(file, JSON.stringify({ createdAt: recent, sizeBytes: 1234 }));
          const ok = await owner.get('/api/v1/admin/health').expect(200);
          expect(ok.body.backup).toEqual({ status: 'ok', lastBackupAt: recent, sizeBytes: 1234 });

          const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
          await writeFile(file, JSON.stringify({ createdAt: old, sizeBytes: 1 }));
          const stale = await owner.get('/api/v1/admin/health').expect(200);
          expect(stale.body.backup).toMatchObject({ status: 'warning', lastBackupAt: old });

          await writeFile(file, 'not json');
          const bad = await owner.get('/api/v1/admin/health').expect(200);
          expect(bad.body.backup.status).toBe('unknown');
        } finally {
          await rm(file, { force: true });
        }
      });

      it('flags secrets that are still on an older key', async () => {
        const { owner } = await world();
        const p = await project(owner, 'Shop');
        await prisma.variable.create({
          data: {
            projectId: p,
            key: 'PW',
            isSecret: true,
            value: new SecretBox(key(9), 7).encrypt('x'),
          },
        });
        const res = await owner.get('/api/v1/admin/health').expect(200);
        expect(res.body.encryption).toMatchObject({ status: 'warning', valuesOnOlderKey: 1 });
      });
    });

    describe('rotate-key', () => {
      it('moves every secret to the new key, is safe to repeat, and stops if one cannot be read', async () => {
        const { owner } = await world();
        const p = await project(owner, 'Shop');
        const oldBox = new SecretBox(key(1), 1);
        const newBox = new SecretBox(key(2), 2).addReadKey(key(1), 1);
        const secret = await prisma.variable.create({
          data: { projectId: p, key: 'PW', isSecret: true, value: oldBox.encrypt('s3cret') },
        });
        const plain = await prisma.variable.create({
          data: { projectId: p, key: 'USER', isSecret: false, value: 'ann' },
        });
        const channel = await prisma.notificationChannel.create({
          data: {
            projectId: p,
            name: 'Hook',
            kind: 'WEBHOOK',
            target: 'https://hook.test',
            secret: oldBox.encrypt('sign'),
          },
        });

        expect(await rotateKeys(prisma, newBox, true)).toMatchObject({ rotated: 2, current: 0 });
        expect(
          SecretBox.versionOf(
            (await prisma.variable.findUniqueOrThrow({ where: { id: secret.id } })).value,
          ),
        ).toBe(1);

        expect(await rotateKeys(prisma, newBox)).toMatchObject({ rotated: 2, unreadable: [] });
        const after = await prisma.variable.findUniqueOrThrow({ where: { id: secret.id } });
        expect(SecretBox.versionOf(after.value)).toBe(2);
        expect(new SecretBox(key(2), 2).decrypt(after.value)).toBe('s3cret'); // old key no longer needed
        expect((await prisma.variable.findUniqueOrThrow({ where: { id: plain.id } })).value).toBe(
          'ann',
        );
        const ch = await prisma.notificationChannel.findUniqueOrThrow({
          where: { id: channel.id },
        });
        expect(new SecretBox(key(2), 2).decrypt(ch.secret!)).toBe('sign');
        expect(await rotateKeys(prisma, newBox)).toMatchObject({ rotated: 0, current: 2 });

        // A value written with a key this install no longer has: nothing is changed.
        const lost = await prisma.variable.create({
          data: {
            projectId: p,
            key: 'OLD',
            isSecret: true,
            value: new SecretBox(key(5), 5).encrypt('z'),
          },
        });
        const stale = await prisma.variable.create({
          data: { projectId: p, key: 'OLD2', isSecret: true, value: oldBox.encrypt('y') },
        });
        const report = await rotateKeys(prisma, newBox);
        expect(report.unreadable).toEqual([`variable ${lost.id}`]);
        expect(
          SecretBox.versionOf(
            (await prisma.variable.findUniqueOrThrow({ where: { id: stale.id } })).value,
          ),
        ).toBe(1);
      });
    });

    describe('branding', () => {
      it('Admins set an accent color; others cannot; bad colors are refused', async () => {
        const { orgId, owner, admin, qa } = await world();
        await qa
          .patch(`/api/v1/organizations/${orgId}`)
          .send({ accentColor: '#0f766e' })
          .expect(403);
        await admin
          .patch(`/api/v1/organizations/${orgId}`)
          .send({ accentColor: 'red' })
          .expect(422);
        const res = await admin
          .patch(`/api/v1/organizations/${orgId}`)
          .send({ accentColor: '#0f766e' })
          .expect(200);
        expect(res.body.accentColor).toBe('#0f766e');
        expect((await qa.get('/api/v1/me').expect(200)).body.organization.accentColor).toBe(
          '#0f766e',
        );
        await owner.patch(`/api/v1/organizations/${orgId}`).send({ name: 'Acme QA 2' }).expect(200);
        expect((await qa.get('/api/v1/me').expect(200)).body.organization.accentColor).toBe(
          '#0f766e',
        );
        await owner.patch(`/api/v1/organizations/${orgId}`).send({ accentColor: null }).expect(200);
        expect((await qa.get('/api/v1/me').expect(200)).body.organization.accentColor).toBeNull();
      });
    });

    describe('bundles', () => {
      async function seedProject(owner: ReturnType<typeof request.agent>) {
        const p = await project(owner, 'Shop');
        const env = (
          await owner
            .post(`/api/v1/projects/${p}/environments`)
            .send({ name: 'Staging', baseUrl: 'https://staging.shop.test' })
            .expect(201)
        ).body;
        await owner
          .post(`/api/v1/projects/${p}/variables`)
          .send({ key: 'USER', value: 'ann', environmentId: env.id })
          .expect(201);
        await owner
          .post(`/api/v1/projects/${p}/variables`)
          .send({ key: 'PASSWORD', value: 'hunter2-very-secret', isSecret: true })
          .expect(201);
        const suite = (
          await owner.post(`/api/v1/projects/${p}/suites`).send({ name: 'Smoke' }).expect(201)
        ).body;
        const group = (
          await owner
            .post(`/api/v1/projects/${p}/step-groups`)
            .send({ name: 'Sign in', definition: def(step('g1')) })
            .expect(201)
        ).body;
        const table = (
          await owner
            .post(`/api/v1/projects/${p}/data-tables`)
            .send({ name: 'Users', columns: ['name'], rows: [{ name: 'ann' }] })
            .expect(201)
        ).body;
        await owner
          .post(`/api/v1/projects/${p}/tests`)
          .send({
            name: 'Buy something',
            suiteId: suite.id,
            definition: {
              ...def({ id: 'u1', type: 'useStepGroup', stepGroupId: group.id }, step('c1')),
              dataTableId: table.id,
            },
          })
          .expect(201);
        return p;
      }

      it('exports without secret values and imports as a copy that is wired to its own groups and tables', async () => {
        const { owner, admin, qa } = await world();
        await seedProject(owner);
        await qa.get('/api/v1/admin/bundle').expect(403);

        const bundle = (await admin.get('/api/v1/admin/bundle').expect(200)).body;
        expect(bundle.format).toBe('flowtest-bundle');
        expect(bundle.projects).toHaveLength(1);
        expect(JSON.stringify(bundle)).not.toContain('hunter2-very-secret');
        const pw = bundle.projects[0].variables.find((v: { key: string }) => v.key === 'PASSWORD');
        expect(pw).toMatchObject({ isSecret: true, value: null });

        await qa.post('/api/v1/admin/bundle').send(bundle).expect(403);
        const res = await admin.post('/api/v1/admin/bundle').send(bundle).expect(201);
        expect(res.body).toMatchObject({
          projects: 1,
          tests: 1,
          renamed: ['Shop (imported)'],
          secretsToEnter: 1,
        });
        const again = await admin.post('/api/v1/admin/bundle').send(bundle).expect(201);
        expect(again.body.renamed).toEqual(['Shop (imported 2)']);

        const copy = await prisma.project.findFirstOrThrow({
          where: { name: 'Shop (imported)' },
          include: {
            tests: { include: { versions: true } },
            stepGroups: true,
            dataTables: true,
            suites: true,
            variables: true,
            environments: true,
          },
        });
        const original = await prisma.project.findFirstOrThrow({ where: { name: 'Shop' } });
        expect(copy.id).not.toBe(original.id);
        const imported = copy.tests[0]!.versions[0]!.definition as {
          steps: { type: string; stepGroupId?: string }[];
          dataTableId: string;
        };
        expect(imported.steps[0]!.stepGroupId).toBe(copy.stepGroups[0]!.id); // not the original's id
        // The copy also holds the project's default table, so look the table up instead of taking the first.
        expect(copy.dataTables.map((x) => x.id)).toContain(imported.dataTableId);
        expect(copy.tests[0]!.suiteId).toBe(copy.suites[0]!.id);
        expect(copy.environments).toHaveLength(1);
        const secret = copy.variables.find((v) => v.key === 'PASSWORD')!;
        expect(secret).toMatchObject({ isSecret: true, value: '' });
        const user = copy.variables.find((v) => v.key === 'USER')!;
        expect(user.environmentId).toBe(copy.environments[0]!.id);

        // The copy runs through the normal API like anything else.
        const list = await admin.get(`/api/v1/projects/${copy.id}/tests`).expect(200);
        expect(list.body.items).toHaveLength(1);
        const actions = (await prisma.auditEvent.findMany()).map((e) => e.action);
        expect(actions).toContain('bundle.exported');
        expect(actions).toContain('bundle.imported');
      });

      it('rejects a broken file without importing anything', async () => {
        const { admin, owner } = await world();
        await seedProject(owner);
        const bundle = (await admin.get('/api/v1/admin/bundle').expect(200)).body;
        const before = await prisma.project.count();
        bundle.projects[0].stepGroups = []; // tests still point at the group
        const res = await admin.post('/api/v1/admin/bundle').send(bundle).expect(400);
        expect(res.body.error.message).toMatch(/step group that is not in the file/);
        await admin.post('/api/v1/admin/bundle').send({ format: 'other' }).expect(422);
        expect(await prisma.project.count()).toBe(before);
      });

      it('never mixes organizations: another organization is not in the export and import goes to your own', async () => {
        const { admin, owner, orgId } = await world();
        await seedProject(owner);
        const other = await prisma.organization.create({
          data: { name: 'Other Co', slug: 'other-co' },
        });
        await prisma.project.create({ data: { organizationId: other.id, name: 'Rival project' } });
        const bundle = (await admin.get('/api/v1/admin/bundle').expect(200)).body;
        expect(bundle.projects.map((p: { name: string }) => p.name)).toEqual(['Shop']);
        await admin.post('/api/v1/admin/bundle').send(bundle).expect(201);
        expect(await prisma.project.count({ where: { organizationId: other.id } })).toBe(1);
        expect(await prisma.project.count({ where: { organizationId: orgId } })).toBe(2);
      });
    });

    describe('tenant isolation sweep', () => {
      it('nothing of another organization shows up in lists, search, the dashboard or an export, and every ID route answers 404', async () => {
        const { owner, admin } = await world();
        await project(owner, 'Ours');
        const other = await prisma.organization.create({
          data: { name: 'Other Co', slug: 'other-co' },
        });
        const otherUser = await prisma.user.create({
          data: { id: 'u-b', name: 'Bea', email: 'bea@other.test', emailVerified: true },
        });
        const p = await prisma.project.create({
          data: { organizationId: other.id, name: 'Rival checkout' },
        });
        const env = await prisma.environment.create({
          data: { projectId: p.id, name: 'Prod', baseUrl: 'https://p.test', isDefault: true },
        });
        const suite = await prisma.testSuite.create({ data: { projectId: p.id, name: 'S' } });
        const test = await prisma.testCase.create({
          data: { projectId: p.id, name: 'Rival checkout test', suiteId: suite.id },
        });
        const version = await prisma.testVersion.create({
          data: { testCaseId: test.id, version: 1, schemaVersion: 1, definition: def(step('a')) },
        });
        const group = await prisma.stepGroup.create({
          data: { projectId: p.id, name: 'Rival checkout group' },
        });
        await prisma.stepGroupVersion.create({
          data: { stepGroupId: group.id, version: 1, schemaVersion: 1, definition: def(step('g')) },
        });
        const table = await prisma.dataTable.create({
          data: { projectId: p.id, name: 'T', columns: ['a'], rows: [{ a: '1' }] },
        });
        const run = await prisma.run.create({
          data: {
            projectId: p.id,
            testCaseId: test.id,
            testVersionId: version.id,
            status: 'PASSED',
          },
        });
        const suiteRun = await prisma.suiteRun.create({
          data: { projectId: p.id, suiteId: suite.id, name: 'Smoke run' },
        });
        const schedule = await prisma.schedule.create({
          data: { projectId: p.id, name: 'Nightly', testCaseId: test.id, cron: '0 2 * * *' },
        });
        const channel = await prisma.notificationChannel.create({
          data: { projectId: p.id, name: 'Hook', kind: 'WEBHOOK', target: 'https://hook.test' },
        });
        const token = await prisma.apiToken.create({
          data: {
            organizationId: other.id,
            name: 'CI',
            prefix: 'ft_x',
            tokenHash: 'hash-b',
            createdById: otherUser.id,
          },
        });
        const recording = await prisma.recording.create({
          data: { projectId: p.id, userId: otherUser.id, name: 'R', startUrl: 'https://p.test' },
        });
        const artifact = await prisma.artifact.create({
          data: {
            projectId: p.id,
            kind: 'screenshot',
            testCaseId: test.id,
            storageKey: 'aa/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png',
            contentType: 'image/png',
            bytes: 1,
          },
        });

        // Lists, search, dashboard and exports never include it.
        for (const a of [owner, admin]) {
          const search = await a.get('/api/v1/search?q=rival').expect(200);
          expect(search.body.items).toEqual([]);
          const dash = await a.get('/api/v1/dashboard').expect(200);
          expect(JSON.stringify(dash.body)).not.toContain('Rival');
          expect(dash.body.totals.projects).toBe(1);
        }
        expect(
          (await owner.get('/api/v1/projects?status=all').expect(200)).body.items.map(
            (x: { name: string }) => x.name,
          ),
        ).toEqual(['Ours']);
        expect(
          JSON.stringify((await admin.get('/api/v1/admin/bundle').expect(200)).body),
        ).not.toContain('Rival');
        expect((await owner.get(`/api/v1/organizations/${other.id}/api-tokens`)).status).toBe(404);

        const calls: [string, string, object?][] = [
          ['get', `/api/v1/step-groups/${group.id}`],
          ['patch', `/api/v1/step-groups/${group.id}`, { name: 'Mine' }],
          ['post', `/api/v1/step-groups/${group.id}/archive`],
          ['get', `/api/v1/step-groups/${group.id}/versions`],
          ['post', `/api/v1/step-groups/${group.id}/versions`, { definition: def(step('x')) }],
          ['post', `/api/v1/step-groups/${group.id}/versions/1/restore`],
          ['get', `/api/v1/projects/${p.id}/step-groups`],
          [
            'post',
            `/api/v1/projects/${p.id}/step-groups`,
            { name: 'x', definition: def(step('x')) },
          ],
          ['get', `/api/v1/data-tables/${table.id}`],
          ['patch', `/api/v1/data-tables/${table.id}`, { name: 'Mine' }],
          ['delete', `/api/v1/data-tables/${table.id}`],
          ['get', `/api/v1/projects/${p.id}/data-tables`],
          ['post', `/api/v1/tests/${test.id}/export`, {}],
          ['post', `/api/v1/tests/${test.id}/export/preview`, {}],
          ['post', `/api/v1/suites/${suite.id}/export`, {}],
          ['post', `/api/v1/suites/${suite.id}/export/preview`, {}],
          ['post', `/api/v1/tests/${test.id}/runs`, {}],
          ['get', `/api/v1/tests/${test.id}/runs`],
          ['get', `/api/v1/runs/${run.id}`],
          ['post', `/api/v1/runs/${run.id}/cancel`],
          ['get', `/api/v1/runs/${run.id}/report`],
          ['get', `/api/v1/projects/${p.id}/runs`],
          ['post', `/api/v1/suites/${suite.id}/runs`, {}],
          ['get', `/api/v1/suite-runs/${suiteRun.id}`],
          ['post', `/api/v1/suite-runs/${suiteRun.id}/cancel`],
          ['get', `/api/v1/suite-runs/${suiteRun.id}/report`],
          ['get', `/api/v1/organizations/${other.id}/run-stats`],
          ['get', `/api/v1/projects/${p.id}/schedules`],
          [
            'post',
            `/api/v1/projects/${p.id}/schedules`,
            { name: 'x', testId: test.id, cron: '0 2 * * *' },
          ],
          ['patch', `/api/v1/schedules/${schedule.id}`, { enabled: false }],
          ['delete', `/api/v1/schedules/${schedule.id}`],
          ['get', `/api/v1/projects/${p.id}/notification-channels`],
          [
            'post',
            `/api/v1/projects/${p.id}/notification-channels`,
            { name: 'x', kind: 'WEBHOOK', target: 'https://x.test' },
          ],
          ['patch', `/api/v1/notification-channels/${channel.id}`, { enabled: false }],
          ['delete', `/api/v1/notification-channels/${channel.id}`],
          ['post', `/api/v1/notification-channels/${channel.id}/test`],
          ['get', `/api/v1/organizations/${other.id}/api-tokens`],
          ['post', `/api/v1/organizations/${other.id}/api-tokens`, { name: 'x' }],
          ['delete', `/api/v1/api-tokens/${token.id}`],
          ['post', `/api/v1/projects/${p.id}/recordings`, { startUrl: 'https://x.test' }],
          ['get', `/api/v1/recordings/${recording.id}`],
          [
            'post',
            `/api/v1/recordings/${recording.id}/events`,
            { events: [{ seq: 1, op: 'undo' }] },
          ],
          ['post', `/api/v1/recordings/${recording.id}/finish`, {}],
          ['post', `/api/v1/recordings/${recording.id}/discard`],
          ['get', `/api/v1/tests/${test.id}/screenshots`],
          ['get', `/api/v1/artifacts/${artifact.id}/content`],
          [
            'post',
            `/api/v1/projects/${p.id}/live-recordings`,
            { startUrl: 'https://x.test', viewport: 'laptop' },
          ],
          ['post', `/api/v1/live-recordings/${recording.id}/input`, { kind: 'back' }],
          ['get', `/api/v1/live-recordings/${recording.id}/stream`],
        ];
        for (const [method, url, body] of calls) {
          const req = (owner as unknown as Record<string, (u: string) => request.Test>)[method]!(
            url,
          );
          const res = await (body ? req.send(body) : req);
          expect(res.status, `${method} ${url}`).toBe(404);
        }
        // Nothing was changed by those attempts.
        expect((await prisma.stepGroup.findUniqueOrThrow({ where: { id: group.id } })).name).toBe(
          'Rival checkout group',
        );
        expect(await prisma.run.count({ where: { projectId: p.id } })).toBe(1);
        expect(await prisma.schedule.count({ where: { projectId: p.id } })).toBe(1);
        expect(
          await prisma.apiToken.count({ where: { organizationId: other.id, revokedAt: null } }),
        ).toBe(1);
        expect(await prisma.environment.count({ where: { id: env.id } })).toBe(1);
      });
    });
  },
);
