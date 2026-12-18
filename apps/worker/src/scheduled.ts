import { RUN_QUEUE, type PgBoss, type RunJob } from '@flowtest/server-kit';
import { migrateDefinition } from '@flowtest/test-format';
import type { Deps } from './execute.js';

/**
 * A schedule's timer fired: queue one run per test it covers. A test that cannot run (archived,
 * no steps) is skipped, and a missing environment records nothing, so a broken schedule is quiet
 * rather than filling history with errors; the schedule's last-run time shows it did not run.
 */
export async function runSchedule(deps: Deps, boss: PgBoss, scheduleId: string): Promise<number> {
  const { prisma } = deps;
  const sch = await prisma.schedule.findUnique({ where: { id: scheduleId } });
  if (!sch || !sch.enabled) return 0;
  const project = await prisma.project.findUnique({ where: { id: sch.projectId } });
  if (!project || project.archivedAt) return 0;
  const envs = await prisma.environment.findMany({
    where: { projectId: sch.projectId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  const env = sch.environmentId ? envs.find((e) => e.id === sch.environmentId) : envs[0];
  // API projects may run without an environment (steps use full addresses); UI projects need one.
  if (!env && project.kind !== 'API') return 0;

  let testIds: string[] = [];
  if (sch.testCaseId) testIds = [sch.testCaseId];
  else if (sch.suiteId) {
    const suites = await prisma.testSuite.findMany({ where: { projectId: sch.projectId } });
    const ids = new Set([sch.suiteId]);
    for (let grew = true; grew;) {
      grew = false;
      for (const s of suites)
        if (s.parentId && ids.has(s.parentId) && !ids.has(s.id)) {
          ids.add(s.id);
          grew = true;
        }
    }
    const tests = await prisma.testCase.findMany({
      where: { projectId: sch.projectId, suiteId: { in: [...ids] }, archivedAt: null },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    testIds = tests.map((t) => t.id);
  }

  if (sch.tagId) {
    const tests = await prisma.testCase.findMany({
      where: { projectId: sch.projectId, archivedAt: null, tags: { some: { tagId: sch.tagId } } },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    testIds = tests.map((t) => t.id);
  }

  const runnable: { testId: string; versionId: string }[] = [];
  for (const id of testIds) {
    const t = await prisma.testCase.findUnique({ where: { id } });
    if (!t || t.archivedAt) continue;
    const v = await prisma.testVersion.findUnique({
      where: { testCaseId_version: { testCaseId: id, version: t.currentVersion } },
    });
    if (!v) continue;
    try {
      if (migrateDefinition(v.definition).steps.length === 0) continue;
    } catch {
      continue;
    }
    runnable.push({ testId: id, versionId: v.id });
  }
  await prisma.schedule.update({ where: { id: sch.id }, data: { lastRunAt: new Date() } });
  if (runnable.length === 0) return 0;

  const common = {
    projectId: sch.projectId,
    environmentId: env?.id ?? null,
    browser: sch.browser,
    viewport: sch.viewport,
    timeoutMs: Number(process.env.RUN_TIMEOUT_MS ?? 300_000),
    retries: Number(process.env.DEFAULT_RETRIES ?? 0),
    scheduleId: sch.id,
  };
  const suiteRun =
    sch.suiteId || sch.tagId
      ? await prisma.suiteRun.create({
          data: {
            projectId: sch.projectId,
            suiteId: sch.suiteId,
            name: sch.name,
            environmentId: env?.id ?? null,
            browser: sch.browser,
            viewport: sch.viewport,
          },
        })
      : null;
  for (const r of runnable) {
    const run = await prisma.run.create({
      data: {
        ...common,
        testCaseId: r.testId,
        testVersionId: r.versionId,
        suiteRunId: suiteRun?.id ?? null,
      },
    });
    await boss.send(RUN_QUEUE, { runId: run.id } satisfies RunJob);
  }
  deps.log.info({ scheduleId, runs: runnable.length }, 'scheduled runs queued');
  return runnable.length;
}
