import {
  send,
  isFailure,
  decideAlert,
  type Channel,
  type RunNotice,
  type SecretBox,
} from '@flowtest/server-kit';
import type { Deps } from './execute.js';

const seconds = (a: Date | null, b: Date | null) =>
  a && b ? Math.round((b.getTime() - a.getTime()) / 100) / 10 : null;

type ChannelScope = { scopeSuiteIds: string[]; scopeTestIds: string[] };
const unscoped = (c: ChannelScope) => c.scopeSuiteIds.length === 0 && c.scopeTestIds.length === 0;

async function deliver(
  deps: Deps,
  projectId: string,
  notice: RunNotice,
  key: string,
  /** Which channels this message is for, given what they watch. */
  watches: (c: ChannelScope) => boolean,
) {
  const channels = await deps.prisma.notificationChannel.findMany({
    where: { projectId, enabled: true },
  });
  for (const c of channels) {
    if (!watches(c)) continue;
    const now = new Date();
    const state = await deps.prisma.alertState.findUnique({
      where: { channelId_key: { channelId: c.id, key } },
    });
    const decision = decideAlert(
      notice.status,
      state,
      {
        onlyFailures: c.onlyFailures,
        onRecovered: c.onRecovered,
        remindAfterMinutes: c.remindAfterMinutes,
      },
      now,
    );
    if (decision.next)
      await deps.prisma.alertState.upsert({
        where: { channelId_key: { channelId: c.id, key } },
        create: { channelId: c.id, key, ...decision.next },
        update: decision.next,
      });
    if (!decision.send) continue;
    const message: RunNotice =
      decision.send === 'recovered'
        ? { ...notice, recovered: { failedRuns: decision.failedRuns } }
        : notice;
    const secret = c.secret ? tryDecrypt(deps.secrets, c.secret) : null;
    const result = await send(
      {
        kind: c.kind as Channel['kind'],
        format: c.format as Channel['format'],
        target: c.targetSecret ? (tryDecrypt(deps.secrets, c.targetSecret) ?? '') : c.target,
        secret,
      },
      message,
      deps.env,
      {
        blockPrivate: deps.env.BLOCK_PRIVATE_TARGETS,
        allowHosts: deps.env.TARGET_ALLOW_HOSTS,
      },
    ).catch((e: unknown) => ({
      ok: false,
      message: e instanceof Error ? e.message : 'Sending failed.',
    }));
    await deps.prisma.notificationChannel.update({
      where: { id: c.id },
      data: {
        lastStatus: result.ok ? 'OK' : result.message.slice(0, 300),
        lastAttemptAt: new Date(),
      },
    });
    if (!result.ok)
      deps.log.error({ channelId: c.id, message: result.message }, 'notification failed');
  }
}

function tryDecrypt(box: SecretBox, value: string): string | null {
  try {
    return box.decrypt(value);
  } catch {
    return null;
  }
}

/**
 * Tells the project's channels a run ended. A run inside a suite run says nothing by itself:
 * the last run to finish sends one message for the whole suite run.
 */
export async function notifyFinished(deps: Deps, runId: string): Promise<void> {
  const { prisma } = deps;
  const run = await prisma.run.findUnique({
    where: { id: runId },
    include: { testCase: true, project: true, environment: true },
  });
  if (!run || run.status === 'QUEUED' || run.status === 'RUNNING') return;
  const base = deps.env.APP_URL.replace(/\/$/, '');

  /** The message for one run of one test. */
  const testNotice = async (r: {
    id: string;
    projectId: string;
    status: string;
    error: string | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    testCase: { name: string };
    environment: { name: string } | null;
  }): Promise<RunNotice> => {
    const failedStep = await prisma.stepResult.findFirst({
      where: { runResult: { runId: r.id }, status: 'FAILED' },
      orderBy: { position: 'asc' },
    });
    return {
      kind: 'run',
      status: r.status,
      name: r.testCase.name,
      projectName: run.project.name,
      environmentName: r.environment?.name ?? null,
      url: `${base}/projects/${r.projectId}/runs/${r.id}`,
      durationSeconds: seconds(r.startedAt, r.finishedAt),
      detail: failedStep
        ? `Failed at: ${failedStep.description}${failedStep.error ? ` (${failedStep.error})` : ''}`
        : r.error,
    };
  };

  if (run.suiteRunId) {
    const siblings = await prisma.run.findMany({
      where: { suiteRunId: run.suiteRunId },
      include: { testCase: true, environment: true },
    });
    if (siblings.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING')) return;
    const claimed = await prisma.suiteRun.updateMany({
      where: { id: run.suiteRunId, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    if (claimed.count === 0) return;
    const sr = await prisma.suiteRun.findUniqueOrThrow({ where: { id: run.suiteRunId } });
    const failed = siblings.filter((r) => isFailure(r.status)).length;
    const passed = siblings.filter((r) => r.status === 'PASSED').length;
    const status = failed > 0 ? 'FAILED' : passed === siblings.length ? 'PASSED' : 'CANCELLED';
    const starts = siblings.map((r) => r.startedAt).filter((d): d is Date => !!d);
    const ends = siblings.map((r) => r.finishedAt).filter((d): d is Date => !!d);
    // Channels watching the whole project, or this suite, get the suite summary.
    await deliver(
      deps,
      run.projectId,
      {
        kind: 'suite_run',
        status,
        name: sr.name,
        projectName: run.project.name,
        environmentName: run.environment?.name ?? null,
        url: `${base}/projects/${run.projectId}/suite-runs/${sr.id}`,
        durationSeconds: seconds(
          starts.length ? new Date(Math.min(...starts.map((d) => d.getTime()))) : null,
          ends.length ? new Date(Math.max(...ends.map((d) => d.getTime()))) : null,
        ),
        counts: { total: siblings.length, passed, failed },
      },
      `suite:${sr.suiteId ?? sr.name}`,
      (c) => unscoped(c) || (!!sr.suiteId && c.scopeSuiteIds.includes(sr.suiteId)),
    );
    // Channels that watch single tests hear about those tests even when a suite ran them.
    for (const r of siblings) {
      await deliver(deps, run.projectId, await testNotice(r), `test:${r.testCaseId}`, (c) =>
        c.scopeTestIds.includes(r.testCaseId),
      );
    }
    return;
  }

  const claimed = await prisma.run.updateMany({
    where: { id: runId, notifiedAt: null },
    data: { notifiedAt: new Date() },
  });
  if (claimed.count === 0) return;
  await deliver(
    deps,
    run.projectId,
    await testNotice(run),
    `test:${run.testCaseId}`,
    (c) => unscoped(c) || c.scopeTestIds.includes(run.testCaseId),
  );
}
