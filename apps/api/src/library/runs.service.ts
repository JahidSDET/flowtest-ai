import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { RUN_QUEUE, startQueue, type PgBoss, type RunJob } from '@flowtest/server-kit';
import type { PrismaClient } from '@flowtest/db';
import type * as C from '@flowtest/contracts';
import { isFinishedRun, suiteRunStatus } from '@flowtest/contracts';
import type { z } from 'zod';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA } from '../common/tokens.js';
import type { Env } from '../config.js';
import { LibraryAccess } from './library-access.service.js';

type StartInput = z.output<typeof C.StartRunSchema>;

const runInclude = {
  testCase: { select: { name: true } },
  testVersion: { select: { version: true } },
  environment: { select: { name: true } },
} as const;

/** Starts, lists and cancels runs. The API only queues work; a worker process runs the browser. */
@Injectable()
export class RunsService implements OnModuleDestroy {
  private queue: Promise<PgBoss> | undefined;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  private boss(): Promise<PgBoss> {
    this.queue ??= startQueue(this.env.DATABASE_URL ?? '').catch((e: unknown) => {
      this.queue = undefined;
      throw e;
    });
    return this.queue;
  }

  async onModuleDestroy() {
    if (this.queue) await (await this.queue).stop({ graceful: false }).catch(() => undefined);
  }

  private async view(id: string) {
    const r = await this.prisma.run.findUniqueOrThrow({ where: { id }, include: runInclude });
    const user = r.startedById
      ? await this.prisma.user.findUnique({ where: { id: r.startedById }, select: { name: true } })
      : null;
    return {
      id: r.id,
      projectId: r.projectId,
      testId: r.testCaseId,
      testName: r.testCase.name,
      testVersion: r.testVersion.version,
      environmentId: r.environmentId,
      environmentName: r.environment?.name ?? null,
      status: r.status,
      browser: r.browser,
      error: r.error,
      startedByName: user?.name ?? null,
      suiteRunId: r.suiteRunId,
      createdAt: r.createdAt.toISOString(),
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
    };
  }

  /** Checks a test can run and works out its environment; throws a plain-language error if not. */
  private async prepareRun(
    projectId: string,
    test: { id: string; currentVersion: number; archivedAt: Date | null },
    input: StartInput,
  ) {
    if (test.archivedAt)
      throw new UnprocessableEntityException(
        'This test is archived. Restore it before running it.',
      );
    const version = await this.prisma.testVersion.findUniqueOrThrow({
      where: { testCaseId_version: { testCaseId: test.id, version: test.currentVersion } },
    });
    const steps = (version.definition as { steps?: unknown[] }).steps ?? [];
    if (steps.length === 0)
      throw new UnprocessableEntityException(
        'This test has no steps yet. Record or add a step, then run it.',
      );
    return version;
  }

  private async environmentFor(projectId: string, input: StartInput) {
    const envs = await this.prisma.environment.findMany({
      where: { projectId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    const environment = input.environmentId
      ? envs.find((e) => e.id === input.environmentId)
      : envs[0];
    if (input.environmentId && !environment)
      throw new UnprocessableEntityException('That environment was not found in this project.');
    if (!environment)
      throw new UnprocessableEntityException(
        'This project has no environment yet. Add one under Environments (the address of the site to test), then run again.',
      );
    return environment;
  }

  private async enqueue(runId: string) {
    try {
      await (await this.boss()).send(RUN_QUEUE, { runId } satisfies RunJob);
    } catch (e) {
      await this.prisma.run.update({
        where: { id: runId },
        data: {
          status: 'ERROR',
          finishedAt: new Date(),
          error: 'The run queue is not available. Ask an admin to check that the database is up.',
        },
      });
      throw e;
    }
  }

  async start(userId: string, testId: string, input: StartInput) {
    const { test, project } = await this.lib.test(userId, testId, 'runs.start', true);
    const version = await this.prepareRun(project.id, test, input);
    const environment = await this.environmentFor(project.id, input);
    const run = await this.prisma.run.create({
      data: {
        projectId: project.id,
        testCaseId: testId,
        testVersionId: version.id,
        environmentId: environment.id,
        browser: input.browser ?? 'chromium',
        timeoutMs: this.env.RUN_TIMEOUT_MS,
        startedById: userId,
      },
    });
    await this.enqueue(run.id);
    await this.audit.record({
      action: 'run.started',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'run',
      resourceId: run.id,
      metadata: { testId },
    });
    return this.view(run.id);
  }

  /** Every runnable test of a suite and the suites below it. Tests that cannot run are skipped. */
  async startSuite(userId: string, suiteId: string, input: StartInput) {
    const { suite, project } = await this.lib.suite(userId, suiteId, 'runs.start', true);
    const all = await this.prisma.testSuite.findMany({ where: { projectId: project.id } });
    const ids = new Set([suite.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const s of all)
        if (s.parentId && ids.has(s.parentId) && !ids.has(s.id)) (ids.add(s.id), (grew = true));
    }
    const tests = await this.prisma.testCase.findMany({
      where: { projectId: project.id, suiteId: { in: [...ids] }, archivedAt: null },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const environment = await this.environmentFor(project.id, input);
    const prepared: { testId: string; versionId: string }[] = [];
    for (const t of tests) {
      try {
        prepared.push({
          testId: t.id,
          versionId: (await this.prepareRun(project.id, t, input)).id,
        });
      } catch {
        /* empty tests are left out of the suite run */
      }
    }
    if (prepared.length === 0)
      throw new UnprocessableEntityException(
        'This suite has no tests with steps to run. Add or record a test, then run again.',
      );
    const suiteRun = await this.prisma.suiteRun.create({
      data: {
        projectId: project.id,
        suiteId: suite.id,
        name: suite.name,
        environmentId: environment.id,
        browser: input.browser ?? 'chromium',
        startedById: userId,
      },
    });
    for (const p of prepared) {
      const run = await this.prisma.run.create({
        data: {
          projectId: project.id,
          testCaseId: p.testId,
          testVersionId: p.versionId,
          environmentId: environment.id,
          browser: input.browser ?? 'chromium',
          timeoutMs: this.env.RUN_TIMEOUT_MS,
          startedById: userId,
          suiteRunId: suiteRun.id,
        },
      });
      await this.enqueue(run.id);
    }
    await this.audit.record({
      action: 'suite_run.started',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'suite_run',
      resourceId: suiteRun.id,
      metadata: { suiteId, tests: prepared.length },
    });
    return this.suiteRunView(suiteRun.id);
  }

  private async suiteRunView(id: string) {
    const sr = await this.prisma.suiteRun.findUniqueOrThrow({ where: { id } });
    const rows = await this.prisma.run.findMany({
      where: { suiteRunId: id },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    const runs = await Promise.all(rows.map((r) => this.view(r.id)));
    const count = (f: (s: string) => boolean) => runs.filter((r) => f(r.status)).length;
    return {
      id: sr.id,
      projectId: sr.projectId,
      suiteId: sr.suiteId,
      name: sr.name,
      status: suiteRunStatus(runs.map((r) => r.status)),
      createdAt: sr.createdAt.toISOString(),
      counts: {
        total: runs.length,
        passed: count((s) => s === 'PASSED'),
        failed: count((s) => s === 'FAILED' || s === 'ERROR' || s === 'TIMED_OUT'),
        active: count((s) => s === 'QUEUED' || s === 'RUNNING'),
        other: count((s) => s === 'CANCELLED'),
      },
      runs,
    };
  }

  async getSuiteRun(userId: string, id: string) {
    const sr = await this.prisma.suiteRun.findUnique({ where: { id } });
    if (!sr) throw new NotFoundException('That suite run was not found.');
    await this.lib.project(userId, sr.projectId, 'content.read');
    return this.suiteRunView(id);
  }

  async cancelSuiteRun(userId: string, id: string) {
    const sr = await this.prisma.suiteRun.findUnique({ where: { id } });
    if (!sr) throw new NotFoundException('That suite run was not found.');
    await this.lib.project(userId, sr.projectId, 'runs.start');
    const runs = await this.prisma.run.findMany({
      where: { suiteRunId: id },
      select: { id: true },
    });
    for (const r of runs) await this.cancel(userId, r.id);
    return this.suiteRunView(id);
  }

  async history(userId: string, projectId: string, q: z.output<typeof C.RunHistoryQuerySchema>) {
    await this.lib.project(userId, projectId, 'content.read');
    const limit = q.limit ?? 25;
    const rows = await this.prisma.run.findMany({
      where: {
        projectId,
        ...(q.status && { status: q.status }),
        ...(q.testId && { testCaseId: q.testId }),
        ...(q.environmentId && { environmentId: q.environmentId }),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
      select: { id: true },
    });
    const page = rows.slice(0, limit);
    return {
      items: await Promise.all(page.map((r) => this.view(r.id))),
      nextCursor: rows.length > limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  /** Calls `send` with the run detail now and each time it changes, until the run finishes or `stopped()`. */
  async stream(
    userId: string,
    runId: string,
    send: (detail: unknown) => void,
    stopped: () => boolean,
  ) {
    await this.findRun(userId, runId, 'content.read');
    let last = '';
    while (!stopped()) {
      const detail = await this.get(userId, runId);
      const json = JSON.stringify(detail);
      if (json !== last) {
        last = json;
        send(detail);
      }
      if (isFinishedRun(detail.status)) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async listForTest(userId: string, testId: string) {
    await this.lib.test(userId, testId, 'content.read');
    const rows = await this.prisma.run.findMany({
      where: { testCaseId: testId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true },
    });
    return { items: await Promise.all(rows.map((r) => this.view(r.id))) };
  }

  private async findRun(userId: string, runId: string, action: 'content.read' | 'runs.start') {
    const run = await this.prisma.run.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('That run was not found.');
    const { project } = await this.lib.project(userId, run.projectId, action);
    return { run, project };
  }

  async get(userId: string, runId: string) {
    await this.findRun(userId, runId, 'content.read');
    const results = await this.prisma.runResult.findMany({
      where: { runId },
      orderBy: { rowIndex: 'asc' },
      include: { steps: { orderBy: { position: 'asc' } } },
    });
    return {
      ...(await this.view(runId)),
      results: results.map((r) => ({
        id: r.id,
        rowIndex: r.rowIndex,
        rowLabel: r.rowLabel,
        status: r.status,
        durationMs: r.durationMs,
        error: r.error,
        logs: r.logs as C.RunLog[],
        traceId: r.traceId,
        steps: r.steps.map((s) => ({
          position: s.position,
          stepId: s.stepId,
          description: s.description,
          status: s.status,
          durationMs: s.durationMs,
          error: s.error,
          screenshotId: s.screenshotId,
        })),
      })),
    };
  }

  async cancel(userId: string, runId: string) {
    const { run, project } = await this.findRun(userId, runId, 'runs.start');
    if (isFinishedRun(run.status)) return this.view(runId);
    // A queued run never starts; a running one stops before its next step.
    await this.prisma.run.updateMany({
      where: { id: runId, status: 'QUEUED' },
      data: { status: 'CANCELLED', finishedAt: new Date(), error: 'The run was cancelled.' },
    });
    await this.prisma.run.updateMany({
      where: { id: runId, status: 'RUNNING' },
      data: { cancelRequested: true },
    });
    await this.audit.record({
      action: 'run.cancelled',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'run',
      resourceId: runId,
    });
    return this.view(runId);
  }
}
