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

describe.skipIf(!hasDb)('AI failure analysis and assistant (needs DATABASE_URL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let ai: Server;
  let answers: string[] = [];
  const prompts: string[] = [];
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    ai = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = JSON.parse(data) as { messages: { content: string }[] };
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
    await new Promise<void>((r) => ai.listen(0, '127.0.0.1', r));
    process.env.TEST_AI_URL = `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`;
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
    ai.close();
  });
  beforeEach(async () => {
    answers = [];
    prompts.length = 0;
    app.get(RateLimitGuard).reset();
    await prisma.$executeRawUnsafe(
      'TRUNCATE "user","session","account","verification","Organization","Member","Invitation","AuditEvent","Project","InstallSettings","AiCall" CASCADE',
    );
  });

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
    await owner
      .post(`/api/v1/projects/${project.id}/variables`)
      .send({ key: 'admin_password', value: SECRET, isSecret: true })
      .expect(201);
    const test = (
      await owner
        .post(`/api/v1/projects/${project.id}/tests`)
        .send({
          name: 'Checkout',
          definition: {
            schemaVersion: 1,
            steps: [
              { id: 's1', type: 'navigate', url: '{{baseUrl}}/cart' },
              {
                id: 's2',
                type: 'click',
                target: { locators: [{ kind: 'role', value: 'button', name: 'Pay' }] },
              },
            ],
          },
        })
        .expect(201)
    ).body;
    return { owner, project, test };
  }

  /** What the worker writes for a run that failed on step 2. */
  async function failedRun(testId: string, projectId: string, suiteRunId?: string) {
    const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: testId } });
    const run = await prisma.run.create({
      data: {
        projectId,
        testCaseId: testId,
        testVersionId: version.id,
        status: 'FAILED',
        ...(suiteRunId ? { suiteRunId } : {}),
      },
    });
    const result = await prisma.runResult.create({
      data: {
        runId: run.id,
        status: 'FAILED',
        logs: [
          { at: 900, kind: 'error', text: `Payment failed for token=abcdef123456 or ${SECRET}` },
          { at: 100, kind: 'console', text: 'noise' },
        ],
      },
    });
    await prisma.stepResult.createMany({
      data: [
        {
          runResultId: result.id,
          position: 0,
          stepId: 's1',
          description: 'Go to /cart',
          status: 'PASSED',
        },
        {
          runResultId: result.id,
          position: 1,
          stepId: 's2',
          description: 'Click the "Pay" button',
          status: 'FAILED',
          error: 'Could not find the element within 15 seconds.',
          pageUrl: 'http://shop.test/cart?session=SECRETSESSION',
          locator: 'role "button" named "Pay"',
          atMs: 1000,
        },
      ],
    });
    return run.id;
  }

  it('explains a failure, offers a reviewed fix, and sends no secrets or query strings', async () => {
    const { owner, project, test } = await setup();
    const runId = await failedRun(test.id, project.id);
    answers = [
      JSON.stringify({
        summary: 'The Pay button was not found.',
        cause: 'The button was probably renamed.',
        suggestions: ['Check the button text.', 'Re-record the step.'],
        fix: {
          stepId: 's2',
          explanation: 'Use the new button name.',
          steps: [
            {
              id: 'x',
              type: 'click',
              target: { locators: [{ kind: 'role', value: 'button', name: 'Place order' }] },
            },
          ],
        },
      }),
    ];
    const res = await owner.post(`/api/v1/runs/${runId}/ai/explain`).send({}).expect(200);
    expect(res.body.summary).toBe('The Pay button was not found.');
    expect(res.body.suggestions).toHaveLength(2);
    expect(res.body.fix).toMatchObject({ testId: test.id, stepId: 's2' });
    expect(res.body.fix.before).toMatchObject({ id: 's2' });
    expect(res.body.fix.after[0]).toMatchObject({ id: 's2', type: 'click' });
    expect(prompts[0]).toContain('Could not find the element');
    expect(prompts[0]).not.toContain(SECRET);
    expect(prompts[0]).not.toContain('abcdef123456');
    expect(prompts[0]).not.toContain('SECRETSESSION');
    expect(prompts[0]).not.toContain('noise');
    expect(prompts[0]).toContain('Go to /cart');
    expect(await prisma.aiCall.count({ where: { purpose: 'explain-failure', status: 'OK' } })).toBe(
      1,
    );
  });

  it('refuses to explain a run that did not fail', async () => {
    const { owner, project, test } = await setup();
    const version = await prisma.testVersion.findFirstOrThrow({ where: { testCaseId: test.id } });
    const run = await prisma.run.create({
      data: {
        projectId: project.id,
        testCaseId: test.id,
        testVersionId: version.id,
        status: 'PASSED',
      },
    });
    const res = await owner.post(`/api/v1/runs/${run.id}/ai/explain`).send({}).expect(422);
    expect(res.body.error.message).toMatch(/no failed step/);
    expect(prompts).toHaveLength(0);
  });

  it('groups failures of a suite run and never loses one the AI left out', async () => {
    const { owner, project, test } = await setup();
    const sr = await prisma.suiteRun.create({ data: { projectId: project.id, name: 'Nightly' } });
    const a = await failedRun(test.id, project.id, sr.id);
    const b = await failedRun(test.id, project.id, sr.id);
    const c = await failedRun(test.id, project.id, sr.id);
    answers = [
      JSON.stringify({
        groups: [
          {
            title: 'Renamed button',
            cause: 'Pay button renamed.',
            suggestion: 'Update the locator.',
            runIds: [a, b, 'not-a-run'],
          },
        ],
      }),
    ];
    const res = await owner.post(`/api/v1/suite-runs/${sr.id}/ai/group-failures`).expect(200);
    expect(res.body.failed).toBe(3);
    expect(res.body.groups[0]).toMatchObject({ title: 'Renamed button' });
    expect(res.body.groups[0].runIds.sort()).toEqual([a, b].sort());
    expect(res.body.groups[1]).toMatchObject({ title: 'Not grouped', runIds: [c] });
  });

  it('answers questions from what the person can see, and says so when asked about nothing', async () => {
    const { owner, project, test } = await setup();
    const runId = await failedRun(test.id, project.id);
    answers = ['The test has two steps.', 'The project has one test.'];
    const one = await owner
      .post(`/api/v1/projects/${project.id}/ai/ask`)
      .send({ question: 'What does this test do?', testId: test.id })
      .expect(200);
    expect(one.body.answer).toBe('The test has two steps.');
    expect(prompts[0]).toContain('Go to {{baseUrl}}/cart'.replace('Go to', 'Go to'));
    expect(prompts[0]).toContain('Checkout');
    const two = await owner
      .post(`/api/v1/projects/${project.id}/ai/ask`)
      .send({ question: 'How is the project doing?', runId })
      .expect(200);
    expect(two.body.answer).toBe('The project has one test.');
    expect(prompts[1]).toContain('Could not find the element');
    await owner
      .post(`/api/v1/projects/${project.id}/ai/ask`)
      .send({ question: 'What about this?', testId: 'someone-elses-test' })
      .expect(404);
  });
});
