import {
  Inject,
  Injectable,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { RUN_QUEUE, type RunJob, type StorageDriver } from '@flowtest/server-kit';
import type { PrismaClient } from '@flowtest/db';
import type * as C from '@flowtest/contracts';
import { isFinishedRun, suiteRunStatus } from '@flowtest/contracts';
import { migrateDefinition, stepGroupsUsed, testKind, type Step } from '@flowtest/test-format';
import type { z } from 'zod';
import { QueueService } from '../common/queue.service.js';
import { AuditService } from '../common/audit.service.js';
import { ENV, PRISMA, STORAGE } from '../common/tokens.js';
import type { Env } from '../config.js';
import { AccessService } from '../accounts/access.service.js';
import { assertBrowser, chooseBrowser, runBrowsers } from './run-browsers.js';
import { LibraryAccess } from './library-access.service.js';

type StartInput = z.output<typeof C.StartRunSchema>;

const runInclude = {
  testCase: { select: { name: true } },
  testVersion: { select: { version: true } },
  environment: { select: { name: true } },
} as const;

/** Starts, lists and cancels runs. The API only queues work; a worker process runs the browser. */
@Injectable()
export class RunsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(ENV) private readonly env: Env,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(LibraryAccess) private readonly lib: LibraryAccess,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
  ) {}

  /**
   * Deletes finished executions for good: results, step data, the report (it is built from the
   * run, so it goes too) and the stored screenshots and traces. Running ones must be cancelled first.
   * A suite run left with no executions is removed as well.
   */
  async deleteMany(userId: string, projectId: string, input: z.output<typeof C.DeleteRunsSchema>) {
    const { project } = await this.lib.project(userId, projectId, 'tests.write', true);
    const ids = [...new Set(input.runIds)];
    const runs = await this.prisma.run.findMany({
      where: { projectId, id: { in: ids } },
      select: { id: true, status: true, suiteRunId: true },
    });
    if (runs.length !== ids.length)
      throw new NotFoundException(
        'Some of the selected executions were not found in this project.',
      );
    const active = runs.filter((r) => !isFinishedRun(r.status)).length;
    if (active > 0)
      throw new ConflictException(
        `${active} of the selected executions are still queued or running. Cancel them or wait for them to finish, then delete.`,
      );
    const files = await this.prisma.artifact.findMany({
      where: { runId: { in: ids } },
      select: { id: true, storageKey: true },
    });
    await this.prisma.artifact.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
    await this.prisma.run.deleteMany({ where: { projectId, id: { in: ids } } });
    for (const f of files) await this.storage.remove(f.storageKey).catch(() => undefined);
    const suiteRunIds = [...new Set(runs.map((r) => r.suiteRunId).filter((x): x is string => !!x))];
    for (const suiteRunId of suiteRunIds) {
      const left = await this.prisma.run.count({ where: { suiteRunId } });
      if (left === 0) await this.prisma.suiteRun.deleteMany({ where: { id: suiteRunId } });
    }
    await this.audit.record({
      action: 'run.deleted',
      organizationId: project.organizationId,
      actorUserId: userId,
      resourceType: 'project',
      resourceId: projectId,
      metadata: { count: String(ids.length) },
    });
    return { deleted: ids.length };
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
      kind: r.kind as C.RunKind,
      browser: r.browser,
      viewport: r.viewport,
      retries: r.retries,
      attempts: r.attempts,
      error: r.error,
      startedByName: user?.name ?? null,
      suiteRunId: r.suiteRunId,
      createdAt: r.createdAt.toISOString(),
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
    };
  }

  /** UI, API or both: from the test's steps and the step groups it uses. Stored on the run so lists need no lookups. */
  private async kindOf(projectId: string, definition: unknown): Promise<C.RunKind> {
    let steps: Step[];
    try {
      steps = migrateDefinition(definition).steps;
    } catch {
      return 'UI';
    }
    const groups = new Map<string, Step[]>();
    const queue = stepGroupsUsed(steps);
    while (queue.length) {
      const id = queue.pop()!;
      if (groups.has(id)) continue;
      const g = await this.prisma.stepGroup.findFirst({ where: { id, projectId } });
      const v = g
        ? await this.prisma.stepGroupVersion.findUnique({
            where: { stepGroupId_version: { stepGroupId: id, version: g.currentVersion } },
          })
        : null;
      let inner: Step[] = [];
      try {
        inner = v ? migrateDefinition(v.definition).steps : [];
      } catch {
        /* a group that cannot be read counts as UI */
      }
      groups.set(id, inner);
      queue.push(...stepGroupsUsed(inner));
    }
    return testKind(steps, (id) => groups.get(id));
  }

  /** Checks a test can run and works out its environment; throws a plain-language error if not. */
  private async prepareRun(test: { id: string; currentVersion: number; archivedAt: Date | null }) {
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

  private async environmentFor(project: { id: string; kind: string }, input: StartInput) {
    const projectId = project.id;
    const envs = await this.prisma.environment.findMany({
      where: { projectId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    const environment = input.environmentId
      ? envs.find((e) => e.id === input.environmentId)
      : envs[0];
    if (input.environmentId && !environment)
      throw new UnprocessableEntityException('That environment was not found in this project.');
    // An API project can run without one: steps may use full addresses. Only {{baseUrl}} needs an environment.
    if (!environment && project.kind === 'API') return null;
    if (!environment)
      throw new UnprocessableEntityException(
        'This project has no environment yet. Add one under Environments (the address of the site to test), then run again.',
      );
    return environment;
  }

  async browsers() {
    return { items: await runBrowsers(this.prisma) };
  }

  private options(input: StartInput) {
    return {
      timeoutMs:
        (input.timeoutMinutes ?? 0) > 0 ? input.timeoutMinutes! * 60_000 : this.env.RUN_TIMEOUT_MS,
      retries: input.retries ?? this.env.DEFAULT_RETRIES,
      stepTimeoutMs: input.stepTimeoutSeconds ? input.stepTimeoutSeconds * 1000 : null,
    };
  }

  private async enqueue(runId: string) {
    try {
      await (await this.queue.boss()).send(RUN_QUEUE, { runId } satisfies RunJob);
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
    const version = await this.prepareRun(test);
    const environment = await this.environmentFor(project, input);
    if (input.idempotencyKey) {
      const existing = await this.prisma.run.findUnique({
        where: {
          projectId_idempotencyKey: { projectId: project.id, idempotencyKey: input.idempotencyKey },
        },
      });
      if (existing) return this.view(existing.id);
    }
    const kind = await this.kindOf(project.id, version.definition);
    const device = await chooseBrowser(this.prisma, input, project);
    if (kind !== 'API') await assertBrowser(this.prisma, device.browser);
    let run;
    try {
      run = await this.prisma.run.create({
        data: {
          projectId: project.id,
          testCaseId: testId,
          testVersionId: version.id,
          kind,
          environmentId: environment?.id ?? null,
          ...device,
          ...this.options(input),
          startedById: userId,
          idempotencyKey: input.idempotencyKey ?? null,
        },
      });
    } catch (e) {
      // Two requests with the same key at once: the loser gets the winner's run.
      const again = input.idempotencyKey
        ? await this.prisma.run.findUnique({
            where: {
              projectId_idempotencyKey: {
                projectId: project.id,
                idempotencyKey: input.idempotencyKey,
              },
            },
          })
        : null;
      if (again) return this.view(again.id);
      throw e;
    }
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
        if (s.parentId && ids.has(s.parentId) && !ids.has(s.id)) {
          ids.add(s.id);
          grew = true;
        }
    }
    const tests = await this.prisma.testCase.findMany({
      where: { projectId: project.id, suiteId: { in: [...ids] }, archivedAt: null },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return this.startGroup(
      userId,
      project,
      tests,
      {
        suiteId: suite.id,
        name: suite.name,
        ordered: suite.ordered,
        stopOnFailure: suite.stopOnFailure,
        loginTestId: suite.loginTestId,
      },
      input,
      'This suite has no tests with steps to run. Add or record a test, then run again.',
    );
  }

  /** Every runnable test that carries at least one of the tags, shown as one suite run. */
  async startByTags(userId: string, projectId: string, input: StartInput & { tagIds: string[] }) {
    const { project } = await this.lib.project(userId, projectId, 'runs.start', true);
    const tags = await this.prisma.tag.findMany({
      where: { projectId, id: { in: input.tagIds } },
      orderBy: { name: 'asc' },
    });
    if (tags.length !== new Set(input.tagIds).size)
      throw new UnprocessableEntityException('One of those tags was not found in this project.');
    const tests = await this.prisma.testCase.findMany({
      where: {
        projectId,
        archivedAt: null,
        tags: { some: { tagId: { in: tags.map((t) => t.id) } } },
      },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return this.startGroup(
      userId,
      project,
      tests,
      { suiteId: null, name: `Tag: ${tags.map((t) => t.name).join(', ')}` },
      input,
      `No tests with steps carry ${tags.length === 1 ? 'that tag' : 'those tags'} yet. Tag a test, then run again.`,
    );
  }

  /** Queue one run per test that can run and group them as one suite run. */
  private async startGroup(
    userId: string,
    project: Awaited<ReturnType<LibraryAccess['project']>>['project'],
    tests: Awaited<ReturnType<PrismaClient['testCase']['findMany']>>,
    group: {
      suiteId: string | null;
      name: string;
      ordered?: boolean;
      stopOnFailure?: boolean;
      loginTestId?: string | null;
    },
    input: StartInput,
    emptyMessage: string,
  ) {
    const environment = await this.environmentFor(project, input);
    const prepared: { testId: string; versionId: string; kind: C.RunKind }[] = [];
    for (const t of tests) {
      try {
        const version = await this.prepareRun(t);
        prepared.push({
          testId: t.id,
          versionId: version.id,
          kind: await this.kindOf(project.id, version.definition),
        });
      } catch {
        /* empty tests are left out of the suite run */
      }
    }
    if (prepared.length === 0) throw new UnprocessableEntityException(emptyMessage);
    // The sign-in test goes first (it is the only one that must finish before the others start).
    const loginTestId = prepared.some((p) => p.testId === group.loginTestId)
      ? (group.loginTestId ?? null)
      : null;
    if (loginTestId) prepared.sort((a, b) => +(b.testId === loginTestId) - +(a.testId === loginTestId));
    const device = await chooseBrowser(this.prisma, input, project);
    if (prepared.some((p) => p.kind !== 'API')) await assertBrowser(this.prisma, device.browser);
    const suiteRun = await this.prisma.suiteRun.create({
      data: {
        projectId: project.id,
        suiteId: group.suiteId,
        name: group.name,
        environmentId: environment?.id ?? null,
        ordered: group.ordered ?? false,
        stopOnFailure: group.stopOnFailure ?? true,
        loginTestId,
        ...device,
        startedById: userId,
      },
    });
    for (const [index, p] of prepared.entries()) {
      const run = await this.prisma.run.create({
        data: {
          projectId: project.id,
          testCaseId: p.testId,
          testVersionId: p.versionId,
          kind: p.kind,
          environmentId: environment?.id ?? null,
          ...device,
          ...this.options(input),
          startedById: userId,
          suiteRunId: suiteRun.id,
          suiteOrder: index,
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
      metadata: { suiteId: group.suiteId, name: group.name, tests: prepared.length },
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

  async listSuiteRuns(userId: string, projectId: string, limit: number) {
    await this.lib.project(userId, projectId, 'content.read');
    const rows = await this.prisma.suiteRun.findMany({
      where: { projectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    const groups = await this.prisma.run.groupBy({
      by: ['suiteRunId', 'status'],
      where: { suiteRunId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    return {
      items: rows.map((sr) => {
        const mine = groups.filter((g) => g.suiteRunId === sr.id);
        const n = (f: (s: string) => boolean) =>
          mine.filter((g) => f(g.status)).reduce((sum, g) => sum + g._count._all, 0);
        return {
          id: sr.id,
          projectId: sr.projectId,
          suiteId: sr.suiteId,
          name: sr.name,
          status: suiteRunStatus(
            mine.flatMap((g) => Array<typeof g.status>(g._count._all).fill(g.status)),
          ),
          createdAt: sr.createdAt.toISOString(),
          counts: {
            total: n(() => true),
            passed: n((s) => s === 'PASSED'),
            failed: n((s) => s === 'FAILED' || s === 'ERROR' || s === 'TIMED_OUT'),
            active: n((s) => s === 'QUEUED' || s === 'RUNNING'),
            other: n((s) => s === 'CANCELLED'),
          },
        };
      }),
    };
  }

  async getSuiteRun(userId: string, id: string) {
    const sr = await this.prisma.suiteRun.findUnique({ where: { id } });
    if (!sr) throw new NotFoundException('That suite run was not found.');
    await this.lib.project(userId, sr.projectId, 'content.read');
    return this.suiteRunView(id);
  }

  /** Delete one suite run with all of its test runs, results and files (same rules as deleting runs). */
  async deleteSuiteRun(userId: string, id: string) {
    const sr = await this.prisma.suiteRun.findUnique({ where: { id } });
    if (!sr) throw new NotFoundException('That suite run was not found.');
    const runs = await this.prisma.run.findMany({
      where: { suiteRunId: id },
      select: { id: true },
    });
    if (runs.length === 0) {
      await this.lib.project(userId, sr.projectId, 'tests.write', true);
      await this.prisma.suiteRun.deleteMany({ where: { id } });
      return;
    }
    await this.deleteMany(userId, sr.projectId, { runIds: runs.map((r) => r.id) });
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
        // UI and API include runs that did both; UI_API is only those.
        ...(q.kind && {
          kind: q.kind === 'UI_API' ? 'UI_API' : { in: [q.kind, 'UI_API'] },
        }),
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
    const { run } = await this.findRun(userId, runId, 'content.read');
    const results = await this.prisma.runResult.findMany({
      where: { runId },
      orderBy: [{ attempt: 'asc' }, { rowIndex: 'asc' }],
      include: { steps: { orderBy: { position: 'asc' } } },
    });
    return {
      ...(await this.view(runId)),
      generatedValues: Array.isArray(run.generatedValues)
        ? (run.generatedValues as unknown as z.infer<typeof C.GeneratedValueSchema>[])
        : [],
      results: results.map((r) => ({
        id: r.id,
        rowIndex: r.rowIndex,
        attempt: r.attempt,
        rowLabel: r.rowLabel,
        status: r.status,
        durationMs: r.durationMs,
        error: r.error,
        logs: r.logs as C.RunLog[],
        traceId: r.traceId,
        videoId: r.videoId,
        replayId: r.replayId,
        steps: r.steps.map((s) => ({
          position: s.position,
          stepId: s.stepId,
          description: s.description,
          status: s.status,
          durationMs: s.durationMs,
          error: s.error,
          screenshotId: s.screenshotId,
          atMs: s.atMs,
          pageUrl: s.pageUrl,
          rawDescription: s.rawDescription,
          locator: s.locator,
          heals: s.heals as C.Heal[],
          api: (s.api as C.ApiRecord | null) ?? null,
          elementId: s.elementId,
          elementVersion: s.elementVersion,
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

  async stats(userId: string, orgId: string) {
    await this.access.requireRoleFor(
      userId,
      orgId,
      'audit.view',
      'That organization was not found.',
    );
    const where = { project: { organizationId: orgId } };
    const since = new Date(Date.now() - 86_400_000);
    const [queued, running, oldest, recent] = await Promise.all([
      this.prisma.run.count({ where: { ...where, status: 'QUEUED' } }),
      this.prisma.run.count({ where: { ...where, status: 'RUNNING' } }),
      this.prisma.run.findFirst({
        where: { ...where, status: 'QUEUED' },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.run.findMany({
        where: { ...where, createdAt: { gte: since } },
        select: { status: true, startedAt: true, finishedAt: true },
      }),
    ]);
    const durations = recent
      .filter((r) => r.startedAt && r.finishedAt)
      .map((r) => (r.finishedAt!.getTime() - r.startedAt!.getTime()) / 1000);
    const n = (s: string[]) => recent.filter((r) => s.includes(r.status)).length;
    return {
      queued,
      running,
      oldestQueuedSeconds: oldest
        ? Math.round((Date.now() - oldest.createdAt.getTime()) / 1000)
        : null,
      last24h: {
        total: recent.length,
        passed: n(['PASSED']),
        failed: n(['FAILED', 'TIMED_OUT']),
        error: n(['ERROR']),
        averageSeconds: durations.length
          ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10
          : null,
      },
    };
  }
}
