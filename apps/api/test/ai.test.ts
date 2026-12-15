import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { RateLimitGuard } from '../src/common/rate-limit.guard.js';
import { AiService } from '../src/ai/ai.service.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const ORIGIN = 'http://localhost:8080';
const PASSWORD = 'correct horse battery';
const KEY = 'sk-test-0123456789abcdef';

describe.skipIf(!hasDb)('optional AI help (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let fake: Server;
  let fakeUrl = '';
  const received: { auth?: string; body: { messages: { role: string; content: string }[] } }[] = [];
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    fake = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        received.push({ auth: req.headers.authorization, body: JSON.parse(data) });
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            model: 'local-model',
            choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
          }),
        );
      });
    });
    await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
    fakeUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`;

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
    fake.close();
  });
  beforeEach(async () => {
    received.length = 0;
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
  async function setup() {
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
      .send({ email: 'qa@acme.test', role: 'QA_ENGINEER' })
      .expect(201);
    await request(http())
      .post('/api/v1/invitations/accept')
      .send({
        token: new URL(inv.body.link).searchParams.get('token')!,
        name: 'Quinn QA',
        password: PASSWORD,
      })
      .expect(204);
    const qa = await signIn('qa@acme.test');
    const project = (await owner.get('/api/v1/projects').expect(200)).body.items[0];
    const user = await prisma.user.findFirstOrThrow({ where: { email: 'owner@acme.test' } });
    return { owner, qa, project, userId: user.id };
  }
  const settings = (over: Record<string, unknown> = {}) => ({
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: fakeUrl,
    model: 'local-model',
    apiKey: KEY,
    monthlyCallCap: 100,
    monthlyTokenCap: 100000,
    keepHistory: false,
    sendScreenshots: false,
    ...over,
  });

  it('is off by default and only Owners and Admins can see or change it', async () => {
    const { owner, qa } = await setup();
    const res = await owner.get('/api/v1/settings/ai').expect(200);
    expect(res.body).toMatchObject({
      enabled: false,
      provider: 'anthropic',
      hasApiKey: false,
      keepHistory: false,
      sendScreenshots: false,
      blockedByServer: false,
    });
    const denied = await qa.get('/api/v1/settings/ai').expect(403);
    expect(denied.body.error.message).toMatch(/Admin or Owner/);
    await qa.put('/api/v1/settings/ai').send(settings()).expect(403);
    await request(http()).get('/api/v1/settings/ai').expect(401);
  });

  it('stores the key encrypted, never returns it, and audits without it', async () => {
    const { owner } = await setup();
    const res = await owner.put('/api/v1/settings/ai').send(settings()).expect(200);
    expect(res.body).toMatchObject({ enabled: true, hasApiKey: true, model: 'local-model' });
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    const row = await prisma.installSettings.findUniqueOrThrow({ where: { id: 'install' } });
    expect(row.aiApiKey).toMatch(/^v1\./);
    expect(row.aiApiKey).not.toContain(KEY);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: 'ai.settings_updated' },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain(KEY);
    // Leaving the key out keeps it; null removes it.
    const noKey: Record<string, unknown> = settings();
    delete noKey.apiKey;
    await owner.put('/api/v1/settings/ai').send(noKey).expect(200);
    expect(
      (await prisma.installSettings.findUniqueOrThrow({ where: { id: 'install' } })).aiApiKey,
    ).not.toBeNull();
    const removed = await owner
      .put('/api/v1/settings/ai')
      .send(settings({ apiKey: null }))
      .expect(200);
    expect(removed.body.hasApiKey).toBe(false);
  });

  it('asks for the service address and model when using a local model', async () => {
    const { owner } = await setup();
    const res = await owner
      .put('/api/v1/settings/ai')
      .send(settings({ baseUrl: null, model: null }))
      .expect(422);
    expect(JSON.stringify(res.body)).toMatch(/service address/);
  });

  it('sends nothing while AI is off, and logs the blocked attempt', async () => {
    const { project, userId } = await setup();
    const ai = app.get(AiService);
    await expect(
      ai.complete(
        { userId, projectId: project.id, purpose: 'generate-test' },
        { messages: [{ role: 'user', content: 'hello' }], maxTokens: 10 },
      ),
    ).rejects.toThrow(/AI is turned off/);
    expect(received).toHaveLength(0);
    expect(await prisma.aiCall.findFirstOrThrow()).toMatchObject({ status: 'BLOCKED' });
  });

  it('checks the connection with a fixed message even while AI is off', async () => {
    const { owner } = await setup();
    await owner
      .put('/api/v1/settings/ai')
      .send(settings({ enabled: false }))
      .expect(200);
    const res = await owner.post('/api/v1/settings/ai/test').expect(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(received).toHaveLength(1);
    expect(received[0]!.auth).toBe(`Bearer ${KEY}`);
    expect(JSON.stringify(received[0]!.body)).not.toMatch(/Acme|Sample/);
  });

  it('reports a bad connection in plain words', async () => {
    const { owner } = await setup();
    await owner
      .put('/api/v1/settings/ai')
      .send(settings({ baseUrl: 'http://127.0.0.1:1/v1' }))
      .expect(200);
    const res = await owner.post('/api/v1/settings/ai/test').expect(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.message).toMatch(/could not reach/i);
  });

  it('needs the project to allow AI too, and only Owners and Admins can allow it', async () => {
    const { owner, qa, project, userId } = await setup();
    await owner.put('/api/v1/settings/ai').send(settings()).expect(200);
    const ai = app.get(AiService);
    const ctx = { userId, projectId: project.id, purpose: 'generate-test' };
    const req = { messages: [{ role: 'user' as const, content: 'hello' }], maxTokens: 10 };
    await expect(ai.complete(ctx, req)).rejects.toThrow(/not allowed in this project/);
    expect(received).toHaveLength(0);

    await qa.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: true }).expect(403);
    const on = await owner
      .patch(`/api/v1/projects/${project.id}`)
      .send({ aiEnabled: true })
      .expect(200);
    expect(on.body.aiEnabled).toBe(true);
    // QA can still change other project settings.
    await qa
      .patch(`/api/v1/projects/${project.id}`)
      .send({ captureScreenshots: false })
      .expect(200);

    const res = await ai.complete(ctx, req);
    expect(res.text).toBe('OK');
    expect(received).toHaveLength(1);
  });

  it('hides passwords and known secrets before sending, and keeps no text unless asked', async () => {
    const { owner, project, userId } = await setup();
    await owner.put('/api/v1/settings/ai').send(settings()).expect(200);
    await owner.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: true }).expect(200);
    const ai = app.get(AiService);
    await ai.complete(
      {
        userId,
        projectId: project.id,
        purpose: 'generate-test',
        known: [{ name: 'admin_password', value: 'Tr0ub4dor&3xyz' }],
      },
      {
        system: 'Use token=abcdef123456 never',
        messages: [
          { role: 'user', content: 'Sign in with Tr0ub4dor&3xyz then password=hunter2hunter2' },
        ],
        maxTokens: 10,
      },
    );
    const sent = JSON.stringify(received[0]!.body);
    expect(sent).not.toContain('Tr0ub4dor');
    expect(sent).not.toContain('hunter2hunter2');
    expect(sent).not.toContain('abcdef123456');
    expect(sent).toContain('{{admin_password}}');
    const call = await prisma.aiCall.findFirstOrThrow();
    expect(call).toMatchObject({
      status: 'OK',
      inputTokens: 10,
      outputTokens: 2,
      prompt: null,
      response: null,
    });

    await owner
      .put('/api/v1/settings/ai')
      .send(settings({ keepHistory: true }))
      .expect(200);
    await ai.complete(
      { userId, projectId: project.id, purpose: 'generate-test' },
      { messages: [{ role: 'user', content: 'password=hunter2hunter2' }], maxTokens: 10 },
    );
    const kept = await prisma.aiCall.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(kept.prompt).toContain('{{redacted}}');
    expect(kept.prompt).not.toContain('hunter2hunter2');
  });

  it('stops at the monthly limit and shows usage', async () => {
    const { owner, project, userId } = await setup();
    await owner
      .put('/api/v1/settings/ai')
      .send(settings({ monthlyCallCap: 1 }))
      .expect(200);
    await owner.patch(`/api/v1/projects/${project.id}`).send({ aiEnabled: true }).expect(200);
    const ai = app.get(AiService);
    const ctx = { userId, projectId: project.id, purpose: 'generate-test' };
    const req = { messages: [{ role: 'user' as const, content: 'hello' }], maxTokens: 10 };
    await ai.complete(ctx, req);
    await expect(ai.complete(ctx, req)).rejects.toThrow(/monthly limit of AI calls/);
    expect(received).toHaveLength(1);
    const usage = (await owner.get('/api/v1/settings/ai/usage').expect(200)).body;
    expect(usage).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 2, callCap: 1 });
    expect(usage.recent.map((r: { status: string }) => r.status)).toEqual(['BLOCKED', 'OK']);
    expect(usage.recent[1]).toMatchObject({
      purpose: 'generate-test',
      projectName: 'Sample project',
      userName: 'Olive Owner',
    });
  });
});
