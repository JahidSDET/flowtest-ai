import type { PrismaClient } from '@flowtest/db';
import type { ProjectHealth } from '@flowtest/contracts';

const BAD = ['FAILED', 'ERROR', 'TIMED_OUT'];
const LAST = 20;

/** How many of the last 20 finished runs passed, and what that means in one word. */
export function healthOf(outcomes: boolean[]): { health: ProjectHealth; passRate: number | null } {
  if (outcomes.length === 0) return { health: 'NO_RUNS', passRate: null };
  const passed = outcomes.filter(Boolean).length;
  const passRate = Math.round((passed / outcomes.length) * 100);
  // outcomes[0] is the newest run.
  if (passRate === 100) return { health: 'PASSING', passRate };
  if (!outcomes[0] && passRate < 80) return { health: 'FAILING', passRate };
  return { health: 'FLAKY', passRate };
}

/** Health of several projects with one query: the newest finished runs, grouped by project. */
export async function projectHealth(prisma: PrismaClient, projectIds: string[]) {
  const out = new Map<string, ReturnType<typeof healthOf>>();
  if (projectIds.length === 0) return out;
  const runs = await prisma.run.findMany({
    where: { projectId: { in: projectIds }, status: { in: ['PASSED', ...BAD] as never[] } },
    orderBy: { createdAt: 'desc' },
    select: { projectId: true, status: true },
    take: Math.min(20_000, projectIds.length * LAST * 5),
  });
  const by = new Map<string, boolean[]>();
  for (const r of runs) {
    const list = by.get(r.projectId) ?? [];
    if (list.length < LAST) list.push(r.status === 'PASSED');
    by.set(r.projectId, list);
  }
  for (const id of projectIds) out.set(id, healthOf(by.get(id) ?? []));
  return out;
}
