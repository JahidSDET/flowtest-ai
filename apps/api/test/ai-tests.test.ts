import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const SECRET = 'Tr0ub4dor&3xyz';

describe.skipIf(!hasDb)('AI test writing (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let ai: Server;
  let worker: Server;
  let answers: string[] = [];
  const prompts: string[] = [];
  const inspected: string[] = [];
  const http = () => app.getHttpServer();

  const listen = (s: Server) =>
    new Promise<string>((r) =>
      s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)),
    );

  beforeAll(async () => {
    ai = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = JSON.parse(data) as { messages: { role: string; content: string }[] };
        prompts.push(body.messages.map((m) => m.content).join('\n---\n'));
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            model: 'local',
            choices: [{ message: { content: answers.shift() ?? '{}' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 100, completion_tokens: 50 },
          }),
        );
      });
    });
    worker = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        inspected.push((JSON.parse(data) as { url: string }).url);
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            title: 'Sign in',
            controls: [
              { role: 'textbox', name: 'Email address' },
              { role: 'button', name: 'Log me in' },
            ],
          }),
        );
      });
    });
    const aiUrl = await listen(ai);
    process.env.WORKER_URL = await listen(worker);
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'silent';
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/setup.js');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bodyParser: false });
    await configureApp(app);
    await app.init();
    prisma = createPrisma();
    process.env.TEST_AI_URL = `${aiUrl}/v1`;
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
    ai.close();
    worker.close();
  });
  beforeEach(async () => {
    answers = [];
    prompts.length = 0;
    inspected.length = 0;
    app.get(RateLimitGuard).reset();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings","AiCall" CASCADE',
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
  async function setup(enable = true) {
    const s = await request(http())
      .post('/api/v1/setup')
      .send({
        adminName: 'Olive Owner',
        adminEmail: 'owner@acme.test',
        adminPassword: PASSWORD,
        organizationName: 'Acme QA',
      })
      .expect(201);
    const owner = await signIn('owner@acme.test');
    const inv = await owner
      .post(`/api/v1/organizations/${s.body.organizationId}/invitations`)
      .send({ email: 'view@acme.test', role: 'VIEWER' })
      .expect(201);
    await request(http())
      .post('/api/v1/invitations/accept')
      .send({
        token: new URL(inv.body.link).searchParams.get('token')!,
        name: 'Vera Viewer',
        password: PASSWORD,
      })
      .expect(204);
    const viewer = await signIn('view@acme.test');
    const project = (await owner.get('/api/v1/projects').expect(200)).body.items[0];
    if (enable) {
      await owner
        .put('/api/v1/settings/ai')
        .send({
          enabled: true,
          provider: 'openai-compatible',
          baseUrl: process.env.TEST_AI_URL,
          model: 'local',
          monthlyCallCap: 100,
          monthlyTokenCap: 1_000_000,
          keepHistory: false,
          sendScreenshots: false,
        })
        .expect(200);
      await owner.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: true }).expect(200);
    }
    return { owner, viewer, project };
  }

  const good = {
    name: 'Sign in works',
    description: 'A user can sign in.',
    steps: [
      { id: 'dup', type: 'navigate', url: '{{baseUrl}}/login' },
      {
        id: 'dup',
        type: 'fill',
        target: { locators: [{ kind: 'label', value: 'Email address' }] },
        value: '{{email}}',
      },
      { id: 'x', type: 'teleport', where: 'moon' },
      { id: 'y', type: 'useStepGroup', stepGroupId: 'no-such-group' },
      {
        id: 'z',
        type: 'click',
        target: { locators: [{ kind: 'role', value: 'button', name: 'Log me in' }] },
      },
    ],
    notes: ['Check the email address.'],
  };

  it('reports why AI is not available, step by step', async () => {
    const { owner, project } = await setup(false);
    const off = await owner.get(`/api/v1/projects/${project.id}/ai/status`).expect(200);
    expect(off.body).toMatchObject({ available: false });
    expect(off.body.reason).toMatch(/turned off/);
    await owner
      .put('/api/v1/settings/ai')
      .send({
        enabled: true,
        provider: 'anthropic',
        monthlyCallCap: 10,
        monthlyTokenCap: 100000,
        keepHistory: false,
        sendScreenshots: false,
      })
      .expect(200);
    expect((await owner.get(`/api/v1/projects/${project.id}/ai/status`)).body.reason).toMatch(
      /not allowed in this project/,
    );
    await owner.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: true }).expect(200);
    expect((await owner.get(`/api/v1/projects/${project.id}/ai/status`)).body).toEqual({
      available: true,
      reason: null,
    });
  });

  it('writes steps from a description, keeps only valid ones, and never sends secret values', async () => {
    const { owner, project } = await setup();
    await owner
      .post(`/api/v1/projects/${project.id}/variables`)
      .send({ key: 'admin_password', value: SECRET, isSecret: true })
      .expect(201);
    answers = [JSON.stringify(good)];
    const res = await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: `Sign in as the admin with password ${SECRET} and check the dashboard` })
      .expect(200);
    expect(res.body.name).toBe('Sign in works');
    expect(res.body.steps.map((s: { type: string }) => s.type)).toEqual([
      'navigate',
      'fill',
      'click',
    ]);
    expect(new Set(res.body.steps.map((s: { id: string }) => s.id)).size).toBe(3);
    expect(res.body.notes).toEqual(
      expect.arrayContaining([
        'Check the email address.',
        expect.stringMatching(/Step 3 was left out/),
        expect.stringMatching(
          /Step 4 was left out because it uses a step group that does not exist/,
        ),
      ]),
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain(SECRET);
    expect(prompts[0]).toContain('{{admin_password}}');
    const call = await prisma.aiCall.findFirstOrThrow();
    expect(call).toMatchObject({ purpose: 'generate-test', status: 'OK' });
    // Nothing was saved.
    expect(await prisma.testCase.count({ where: { name: 'Sign in works' } })).toBe(0);
  });

  it('can look at the start page first and tells the assistant what is really there', async () => {
    const { owner, project } = await setup();
    const envs = await owner.get(`/api/v1/projects/${project.id}/environments`).expect(200);
    answers = [JSON.stringify(good)];
    const res = await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({
        goal: 'Sign in with a valid account',
        startUrl: '/login',
        environmentId: envs.body.items[0].id,
        lookAtPage: true,
      })
      .expect(200);
    expect(res.body.lookedAtPage).toBe(true);
    expect(inspected[0]).toMatch(/\/login$/);
    expect(prompts[0]).toContain('Log me in');
    expect(prompts[0]).toContain('Email address');
  });

  it('retries once when the answer is not valid, and fails clearly when it never is', async () => {
    const { owner, project } = await setup();
    answers = ['not json at all', JSON.stringify(good)];
    await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'Sign in with a valid account' })
      .expect(200);
    expect(prompts).toHaveLength(2);

    answers = ['nope', 'still nope'];
    const bad = await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'Sign in with a valid account' })
      .expect(502);
    expect(bad.body.error.message).toMatch(/expected format/);

    answers = [JSON.stringify({ name: 'x', steps: [{ type: 'bogus' }] })];
    const none = await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'Sign in with a valid account' })
      .expect(422);
    expect(none.body.error.message).toMatch(/usable steps/);
  });

  it('is refused for viewers, short descriptions and projects that have not allowed AI', async () => {
    const { owner, viewer, project } = await setup();
    await viewer
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'Sign in with a valid account' })
      .expect(403);
    await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'short' })
      .expect(422);
    await owner.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: false }).expect(200);
    const off = await owner
      .post(`/api/v1/projects/${project.id}/ai/generate-test`)
      .send({ goal: 'Sign in with a valid account' })
      .expect(403);
    expect(off.body.error.message).toMatch(/not allowed in this project/);
    expect(prompts).toHaveLength(0);
  });

  it('suggests a replacement for one step and keeps its id', async () => {
    const { owner, project } = await setup();
    const test = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({
          name: 'Rewrite me',
          definition: {
            schemaVersion: 1,
            steps: [
              { id: 's1', type: 'navigate', url: '{{baseUrl}}/login' },
              { id: 's2', type: 'click', target: { locators: [{ kind: 'text', value: 'Go' }] } },
            ],
          },
        })
        .expect(201)
    ).body;
    answers = [
      JSON.stringify({
        steps: [
          {
            id: 'whatever',
            type: 'waitFor',
            target: { locators: [{ kind: 'text', value: 'Go' }] },
          },
          { id: 'again', type: 'click', target: { locators: [{ kind: 'text', value: 'Go' }] } },
        ],
        notes: ['Added a wait before the click.'],
      }),
    ];
    const res = await owner
      .post(`/api/v1/tests/${test.id}/ai/rewrite-step`)
      .send({ stepId: 's2', instruction: 'wait for the Go button before clicking' })
      .expect(200);
    expect(res.body.before).toMatchObject({ id: 's2', type: 'click' });
    expect(res.body.after.map((s: { type: string }) => s.type)).toEqual(['waitFor', 'click']);
    expect(res.body.after[0].id).toBe('s2');
    expect(res.body.after[1].id).not.toBe('s2');
    expect(res.body.notes).toEqual(['Added a wait before the click.']);
    expect(prompts[0]).toContain('wait for the Go button');
    await owner
      .post(`/api/v1/tests/${test.id}/ai/rewrite-step`)
      .send({ stepId: 'missing', instruction: 'do something else' })
      .expect(404);
  });
});
