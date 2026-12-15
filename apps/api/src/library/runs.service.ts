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
import { isFinishedRun } from '@flowtest/contracts';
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
      createdAt: r.createdAt.toISOString(),
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
    };
  }

  async start(userId: string, testId: string, input: StartInput) {
    const { test, project } = await this.lib.test(userId, testId, 'runs.start', true);
    if (test.archivedAt)
      throw new UnprocessableEntityException(
        'This test is archived. Restore it before running it.',
      );
    const version = await this.prisma.testVersion.findUniqueOrThrow({
      where: { testCaseId_version: { testCaseId: testId, version: test.currentVersion } },
    });
    const steps = (version.definition as { steps?: unknown[] }).steps ?? [];
    if (steps.length === 0)
      throw new UnprocessableEntityException(
        'This test has no steps yet. Record or add a step, then run it.',
      );
    const envs = await this.prisma.environment.findMany({
      where: { projectId: project.id },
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
    try {
      await (await this.boss()).send(RUN_QUEUE, { runId: run.id } satisfies RunJob);
    } catch (e) {
      await this.prisma.run.update({
        where: { id: run.id },
        data: {
          status: 'ERROR',
          finishedAt: new Date(),
          error: 'The run queue is not available. Ask an admin to check that the database is up.',
        },
      });
      throw e;
    }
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
