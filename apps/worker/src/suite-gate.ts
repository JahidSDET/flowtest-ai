import type { Deps } from './execute.js';
import { finish } from './execute.js';

/** How long a run waits before looking again at the tests it is waiting for. */
export const GATE_RETRY_SECONDS = 3;

const OPEN = ['QUEUED', 'RUNNING'];

/**
 * Decides whether a queued run of a suite run may start now.
 *  - "go": nothing stands in its way.
 *  - "wait": a test it depends on is still queued or running; ask again in a few seconds.
 *  - "skipped": a test it depends on did not pass, so this run was ended without starting.
 *
 * What a run depends on: in an ordered suite run, every test before it (and it is skipped when
 * "stop on failure" is on and one of them did not pass); with a sign-in test, that test (and the run is
 * skipped when the sign-in did not pass, because nothing could work without it).
 */
export async function gateRun(deps: Deps, runId: string): Promise<'go' | 'wait' | 'skipped'> {
  const run = await deps.prisma.run.findUnique({
    where: { id: runId },
    select: {
      status: true,
      suiteRunId: true,
      suiteOrder: true,
      testCaseId: true,
      suiteRun: { select: { ordered: true, stopOnFailure: true, loginTestId: true } },
    },
  });
  if (!run || run.status !== 'QUEUED' || !run.suiteRunId || !run.suiteRun) return 'go';
  const { ordered, stopOnFailure, loginTestId } = run.suiteRun;
  if (!ordered && !loginTestId) return 'go';
  const isLogin = loginTestId === run.testCaseId;
  if (isLogin && !ordered) return 'go';
  const others = await deps.prisma.run.findMany({
    where: { suiteRunId: run.suiteRunId, id: { not: runId } },
    select: { status: true, suiteOrder: true, testCaseId: true, testCase: { select: { name: true } } },
  });
  const before = others.filter((o) => o.suiteOrder < run.suiteOrder);
  const login = loginTestId ? others.find((o) => o.testCaseId === loginTestId) : undefined;
  const waitFor = ordered ? before : login && !isLogin ? [login] : [];
  if (waitFor.some((o) => OPEN.includes(o.status))) return 'wait';
  // Everything it depends on is over. Did it all pass?
  const broken = (login && !isLogin && login.status !== 'PASSED' ? login : undefined) ??
    (ordered && stopOnFailure ? waitFor.find((o) => o.status !== 'PASSED') : undefined);
  if (!broken) return 'go';
  const reason =
    broken === login
      ? `Skipped: the sign-in test "${broken.testCase.name}" did not pass, so there is no saved login for this test.`
      : `Skipped: the earlier test "${broken.testCase.name}" did not pass, and this suite stops at the first failure.`;
  const claimed = await deps.prisma.run.updateMany({
    where: { id: runId, status: 'QUEUED' },
    data: { status: 'CANCELLED', finishedAt: new Date(), error: reason },
  });
  if (claimed.count > 0) await finish(deps, runId, 'CANCELLED', reason);
  return 'skipped';
}
