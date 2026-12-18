import 'reflect-metadata';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { LocalDiskStorage } from '@flowtest/server-kit';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
// Smallest valid files: a PNG header and a JPEG header are enough for the type check.
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('fake-png-body')]);
const JPG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.from('fake-jpeg-body')]);

const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
const add = (seq: number, step: object) => ({ seq, op: 'add' as const, step });
const loginFlow = [
  add(1, { id: 'a1', type: 'navigate', url: 'https://shop.test/login' }),
  add(2, { id: 'a2', type: 'fill', target: label('Email'), value: 'q' }),
  add(3, { id: 'a3', type: 'fill', target: label('Email'), value: 'qa@shop.test' }),
  add(4, { id: 'a4', type: 'fill', target: label('Password'), value: '{{password}}' }),
  add(5, {
    id: 'a5',
    type: 'click',
    target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
  }),
  add(6, { id: 'a6', type: 'assertUrl', url: '/account', match: 'contains' }),
];

describe('LocalDiskStorage', () => {
  it('stores, reads and removes files, and refuses keys that escape the folder', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ft-storage-'));
    try {
      const s = new LocalDiskStorage(dir);
      const key = await s.put(Buffer.from('hello'), 'png');
      expect((await s.get(key)).toString()).toBe('hello');
      await s.remove(key);
      await s.remove(key);
      await expect(s.get(key)).rejects.toThrow();
      await expect(s.get('../../etc/passwd')).rejects.toThrow(/Invalid storage key/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!hasDb)('recorder API (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let storageDir: string;
  const http = () => app.getHttpServer();
  const files = () =>
    readdirSync(storageDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    storageDir = mkdtempSync(path.join(tmpdir(), 'ft-rec-'));
    process.env.STORAGE_PATH = storageDir;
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
    rmSync(storageDir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    rmSync(storageDir, { recursive: true, force: true });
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
    const invite = async (role: string) => {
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
    };
    const qa = await invite('QA_ENGINEER');
    const viewer = await invite('VIEWER');
    const project = (await owner.post('/api/v1/projects').send({ name: 'Shop' }).expect(201)).body;
    return { owner, qa, viewer, projectId: project.id as string };
  }
  const start = async (a: ReturnType<typeof request.agent>, projectId: string) =>
    (
      await a
        .post(`/api/v1/projects/${projectId}/recordings`)
        .send({ startUrl: 'https://shop.test/login' })
        .expect(201)
    ).body as {
      id: string;
      name: string;
      lastSeq: number;
      status: string;
      captureScreenshots: boolean;
    };

  it('a project can turn step screenshots off; recorders are told and uploads are refused', async () => {
    const { owner, qa, projectId } = await world();
    const on = await start(qa, projectId);
    expect(on).toMatchObject({ captureScreenshots: true });
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ captureScreenshots: false })
      .expect(200);
    expect(
      (await owner.get(`/api/v1/projects/${projectId}`).expect(200)).body.captureScreenshots,
    ).toBe(false);
    const off = await start(qa, projectId);
    expect(off.captureScreenshots).toBe(false);
    await qa
      .post(`/api/v1/recordings/${off.id}/events`)
      .send({ events: loginFlow.slice(0, 1) })
      .expect(200);
    const refused = await qa
      .put(`/api/v1/recordings/${off.id}/screenshots/a1`)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(409);
    expect(JSON.stringify(refused.body)).toContain('turned off');
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ captureScreenshots: true })
      .expect(200);
  });

  it('records a login flow and turns it into a draft test with screenshots', async () => {
    const { qa, projectId } = await world();
    const rec = await start(qa, projectId);
    expect(rec).toMatchObject({ name: 'Recording of shop.test', lastSeq: 0, status: 'RECORDING' });

    const first = await qa
      .post(`/api/v1/recordings/${rec.id}/events`)
      .send({ events: loginFlow.slice(0, 3) })
      .expect(200);
    expect(first.body.lastSeq).toBe(3);
    // Resending the same batch plus new steps stores each step once.
    const second = await qa
      .post(`/api/v1/recordings/${rec.id}/events`)
      .send({ events: loginFlow })
      .expect(200);
    expect(second.body.lastSeq).toBe(6);
    expect(await prisma.recordingEvent.count({ where: { recordingId: rec.id } })).toBe(6);

    for (const id of ['a1', 'a5']) {
      await qa
        .put(`/api/v1/recordings/${rec.id}/screenshots/${id}`)
        .set('Content-Type', 'image/png')
        .send(PNG)
        .expect(200);
    }
    // a3 is merged away into a2, so its screenshot is cleaned up when the test is saved.
    await qa
      .put(`/api/v1/recordings/${rec.id}/screenshots/a3`)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(200);
    // a2 becomes part of the merged email step (it keeps a2's id), so its screenshot stays.
    await qa
      .put(`/api/v1/recordings/${rec.id}/screenshots/a2`)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(200);

    const done = await qa
      .post(`/api/v1/recordings/${rec.id}/finish`)
      .send({ name: 'Login works' })
      .expect(200);
    expect(done.body).toMatchObject({ stepCount: 5, missingVariables: ['password'] });
    // Finishing twice gives the same test, not a second one.
    const again = await qa.post(`/api/v1/recordings/${rec.id}/finish`).send({}).expect(200);
    expect(again.body.testId).toBe(done.body.testId);

    const test = (await qa.get(`/api/v1/tests/${done.body.testId}`).expect(200)).body;
    expect(test).toMatchObject({ name: 'Login works', status: 'DRAFT' });
    expect(test.definition.steps.map((s: { type: string }) => s.type)).toEqual([
      'navigate',
      'fill',
      'fill',
      'click',
      'assertUrl',
    ]);
    expect(test.definition.steps[1].value).toBe('qa@shop.test');

    const shots = (await qa.get(`/api/v1/tests/${done.body.testId}/screenshots`).expect(200)).body;
    expect(shots.items.map((s: { stepId: string }) => s.stepId).sort()).toEqual(['a1', 'a2', 'a5']);
    expect(files()).toHaveLength(3);
    const file = await qa.get(`/api/v1/artifacts/${shots.items[0].id}/content`).expect(200);
    expect(file.headers['content-type']).toContain('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');

    await qa
      .post(`/api/v1/recordings/${rec.id}/events`)
      .send({ events: [add(7, { id: 'a7', type: 'navigate', url: 'https://shop.test' })] })
      .expect(409);
  });

  it('hands a recording to an open test without saving it, and only once', async () => {
    const { qa, viewer, projectId } = await world();
    const made = await qa
      .post(`/api/v1/projects/${projectId}/tests`)
      .send({ name: 'Existing test' })
      .expect(201);
    const testId = made.body.id as string;
    const rec = await start(qa, projectId);
    await qa.post(`/api/v1/recordings/${rec.id}/events`).send({ events: loginFlow }).expect(200);
    await qa
      .put(`/api/v1/recordings/${rec.id}/screenshots/a1`)
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(200);

    const first = await qa
      .post(`/api/v1/recordings/${rec.id}/add-to-test`)
      .send({ testId })
      .expect(200);
    expect(first.body.steps).toHaveLength(5);
    expect(first.body.missingVariables).toEqual(['password']);
    // Nothing was saved: the editor does that. Asking again gives the same steps.
    const again = await qa
      .post(`/api/v1/recordings/${rec.id}/add-to-test`)
      .send({ testId })
      .expect(200);
    expect(again.body.steps).toEqual(first.body.steps);
    const test = (await qa.get(`/api/v1/tests/${testId}`).expect(200)).body;
    expect(test.currentVersion).toBe(1);
    // The recording is spent: it cannot become another test, and read-only roles cannot use it.
    await qa.post(`/api/v1/recordings/${rec.id}/finish`).send({}).expect(200);
    await viewer.post(`/api/v1/recordings/${rec.id}/add-to-test`).send({ testId }).expect(404);
  });

  it('applies undo and reports a gap in the sequence', async () => {
    const { qa, projectId } = await world();
    const rec = await start(qa, projectId);
    await qa
      .post(`/api/v1/recordings/${rec.id}/events`)
      .send({
        events: [loginFlow[0], { seq: 2, op: 'undo' }, loginFlow[0]!].map((e, i) => ({
          ...e,
          seq: i + 1,
        })),
      })
      .expect(200);
    const gap = await qa
      .post(`/api/v1/recordings/${rec.id}/events`)
      .send({ events: [{ ...loginFlow[4]!, seq: 9 }] })
      .expect(409);
    expect(gap.body.error.message).toContain('Resume from step 4');
    const state = await qa.get(`/api/v1/recordings/${rec.id}`).expect(200);
    expect(state.body.lastSeq).toBe(3);
  });

  it('refuses an empty recording, bad images and other people', async () => {
    const { qa, owner, viewer, projectId } = await world();
    const rec = await start(qa, projectId);
    const empty = await qa.post(`/api/v1/recordings/${rec.id}/finish`).send({}).expect(400);
    expect(empty.body.error.message).toContain('Nothing was recorded');
    await qa
      .put(`/api/v1/recordings/${rec.id}/screenshots/a1`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<script>alert(1)</script>'))
      .expect(400);
    await qa
      .put(`/api/v1/recordings/${rec.id}/screenshots/..%2Fx`)
      .set('Content-Type', 'image/jpeg')
      .send(JPG)
      .expect(400);
    // Not the owner of the recording, and read-only roles cannot start one.
    await owner.get(`/api/v1/recordings/${rec.id}`).expect(404);
    await viewer
      .post(`/api/v1/projects/${projectId}/recordings`)
      .send({ startUrl: 'https://shop.test' })
      .expect(403);
    await qa
      .post(`/api/v1/projects/${projectId}/recordings`)
      .send({ startUrl: 'not a url' })
      .expect(422);
  });

  it('only Admins and Owners choose whether passing tests keep a video', async () => {
    const { owner, qa, projectId } = await world();
    expect(
      (await owner.get(`/api/v1/projects/${projectId}`).expect(200)).body.recordPassedVideo,
    ).toBe(false);
    await qa.patch(`/api/v1/projects/${projectId}`).send({ recordPassedVideo: true }).expect(403);
    await owner
      .patch(`/api/v1/projects/${projectId}`)
      .send({ recordPassedVideo: true })
      .expect(200);
    expect(
      (await owner.get(`/api/v1/projects/${projectId}`).expect(200)).body.recordPassedVideo,
    ).toBe(true);
    // Other settings stay open to QA Engineers.
    await qa.patch(`/api/v1/projects/${projectId}`).send({ captureScreenshots: false }).expect(200);
  });

  it('serves a run video in byte ranges so the player can jump around', async () => {
    const { owner, projectId } = await world();
    const bytes = Buffer.from('0123456789'.repeat(10));
    const key = await new LocalDiskStorage(storageDir).put(bytes, 'webm');
    const a = await prisma.artifact.create({
      data: {
        projectId,
        kind: 'run-video',
        storageKey: key,
        contentType: 'video/webm',
        bytes: bytes.length,
      },
    });
    const url = `/api/v1/artifacts/${a.id}/content`;
    const whole = await owner.get(url).buffer(true).expect(200);
    expect(whole.headers['accept-ranges']).toBe('bytes');
    expect(whole.body.length).toBe(100);
    const part = await owner.get(url).set('Range', 'bytes=10-19').buffer(true).expect(206);
    expect(part.headers['content-range']).toBe('bytes 10-19/100');
    expect(part.body.toString()).toBe('0123456789');
    const tail = await owner.get(url).set('Range', 'bytes=95-').buffer(true).expect(206);
    expect(tail.body.toString()).toBe('56789');
    await owner.get(url).set('Range', 'bytes=500-600').expect(416);
  });

  it('keeps screenshots private to the project and removes them when a recording is discarded', async () => {
    const { qa, viewer, owner, projectId } = await world();
    const rec = await start(qa, projectId);
    await qa.post(`/api/v1/recordings/${rec.id}/events`).send({ events: loginFlow }).expect(200);
    const shot = (
      await qa
        .put(`/api/v1/recordings/${rec.id}/screenshots/a1`)
        .set('Content-Type', 'image/jpeg')
        .send(JPG)
        .expect(200)
    ).body;
    expect(shot.contentType).toBe('image/jpeg');
    // Before it becomes a test, only the person recording can see the screenshot.
    await viewer.get(`/api/v1/artifacts/${shot.id}/content`).expect(404);
    await owner.get(`/api/v1/artifacts/${shot.id}/content`).expect(404);
    await qa.post(`/api/v1/recordings/${rec.id}/discard`).expect(200);
    expect(files()).toHaveLength(0);
    await qa.get(`/api/v1/artifacts/${shot.id}/content`).expect(404);
    await qa.post(`/api/v1/recordings/${rec.id}/finish`).send({}).expect(409);
    await request(http()).get(`/api/v1/artifacts/${shot.id}/content`).expect(401);
  });
});
