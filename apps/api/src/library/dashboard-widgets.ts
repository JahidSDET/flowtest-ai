import { can, type WidgetData, type WidgetId, type WidgetQuery } from '@flowtest/contracts';
import type { PrismaClient } from '@flowtest/db';

const DAY = 24 * 60 * 60 * 1000;
const BAD = ['FAILED', 'ERROR', 'TIMED_OUT'] as const;
const table = (columns: string[], rows: string[][], empty: string): WidgetData => ({
  kind: 'table',
  columns,
  rows,
  empty,
});
const ms = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
const when = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');

interface WidgetContext {
  prisma: PrismaClient;
  organizationId: string;
  role: Parameters<typeof can>[0];
  query: WidgetQuery;
}

/** Groups an error message into a cause a person can act on. */
function causeOf(error: string): string {
  const e = error.toLowerCase();
  if (/could not find|could not be found|not visible|did not appear|found \d+ elements/.test(e))
    return 'An element was not found';
  if (/could not be reached|the request to|connection|not valid json/.test(e))
    return 'A service could not be reached';
  if (/did not load|took longer|time limit|timeout/.test(e)) return 'Step timed out';
  if (/the check failed|but it should|does not contain|is missing|should be|expected/.test(e))
    return 'A check did not match';
  return 'Something else';
}

type Provider = (c: WidgetContext) => Promise<WidgetData>;

/** One function per widget id. Add an entry here (and in WIDGETS) to add a widget. */
export const PROVIDERS: Record<WidgetId, Provider> = {
  async passRateTrend(c) {
    const runs = await c.prisma.run.findMany({
      where: runWhere(c, { status: { in: ['PASSED', ...BAD] } }),
      select: { createdAt: true, status: true },
      take: 20_000,
    });
    const byDay = new Map<string, { passed: number; total: number }>();
    for (const r of runs) {
      const day = r.createdAt.toISOString().slice(0, 10);
      const d = byDay.get(day) ?? { passed: 0, total: 0 };
      d.total++;
      if (r.status === 'PASSED') d.passed++;
      byDay.set(day, d);
    }
    return {
      kind: 'trend',
      unit: 'percent',
      points: [...byDay.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([label, d]) => ({
          label,
          value: Math.round((d.passed / d.total) * 100),
          total: d.total,
        })),
    };
  },
  async passRateByType(c) {
    const runs = await c.prisma.run.groupBy({
      by: ['kind', 'status'],
      where: runWhere(c, { status: { in: ['PASSED', ...BAD] } }),
      _count: { _all: true },
    });
    const label = { UI: 'UI tests', API: 'API tests', UI_API: 'UI + API tests' } as const;
    const rows = (['UI', 'API', 'UI_API'] as const).flatMap((kind) => {
      const mine = runs.filter((r) => r.kind === kind);
      const total = mine.reduce((n, r) => n + r._count._all, 0);
      if (total === 0) return [];
      const passed = mine
        .filter((r) => r.status === 'PASSED')
        .reduce((n, r) => n + r._count._all, 0);
      return [
        [label[kind], String(total), String(passed), `${Math.round((passed / total) * 100)}%`],
      ];
    });
    return table(['Type', 'Runs', 'Passed', 'Pass rate'], rows, 'No finished runs in this period.');
  },
  async recentRuns(c) {
    const runs = await c.prisma.run.findMany({
      where: runWhere(c),
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { testCase: { select: { name: true } }, project: { select: { name: true } } },
    });
    return table(
      ['Test', 'Type', 'Project', 'Result', 'When'],
      runs.map((r) => [
        r.testCase.name,
        { UI: 'UI', API: 'API', UI_API: 'UI + API' }[r.kind as 'UI' | 'API' | 'UI_API'] ?? r.kind,
        r.project.name,
        r.status,
        when(r.createdAt),
      ]),
      'No runs in this period.',
    );
  },
  async flakyTests(c) {
    const runs = await c.prisma.run.findMany({
      where: runWhere(c, { status: { in: ['PASSED', ...BAD] } }),
      select: { status: true, testCase: { select: { id: true, name: true } } },
      take: 20_000,
    });
    const m = new Map<string, { name: string; pass: number; fail: number }>();
    for (const r of runs) {
      const x = m.get(r.testCase.id) ?? { name: r.testCase.name, pass: 0, fail: 0 };
      if (r.status === 'PASSED') x.pass++;
      else x.fail++;
      m.set(r.testCase.id, x);
    }
    const rows = [...m.values()]
      .filter((x) => x.pass > 0 && x.fail > 0)
      .sort((a, b) => b.fail / (b.pass + b.fail) - a.fail / (a.pass + a.fail))
      .slice(0, 10)
      .map((x) => [
        x.name,
        `${x.fail} of ${x.pass + x.fail}`,
        `${Math.round((x.fail / (x.pass + x.fail)) * 100)}%`,
      ]);
    return table(
      ['Test', 'Failed runs', 'Failure rate'],
      rows,
      'No test both passed and failed in this period.',
    );
  },
  async slowestTests(c) {
    const runs = await c.prisma.run.findMany({
      where: runWhere(c, { status: 'PASSED', startedAt: { not: null }, finishedAt: { not: null } }),
      select: { startedAt: true, finishedAt: true, testCase: { select: { id: true, name: true } } },
      take: 20_000,
    });
    const m = new Map<string, { name: string; total: number; n: number }>();
    for (const r of runs) {
      const x = m.get(r.testCase.id) ?? { name: r.testCase.name, total: 0, n: 0 };
      x.total += r.finishedAt!.getTime() - r.startedAt!.getTime();
      x.n++;
      m.set(r.testCase.id, x);
    }
    const rows = [...m.values()]
      .sort((a, b) => b.total / b.n - a.total / a.n)
      .slice(0, 10)
      .map((x) => [x.name, ms(x.total / x.n), String(x.n)]);
    return table(['Test', 'Average time', 'Runs'], rows, 'No passed runs in this period.');
  },
  async healedLocators(c) {
    const rows = await c.prisma.stepResult.findMany({
      where: { healed: true, runResult: { run: runWhere(c) } },
      select: {
        description: true,
        runResult: { select: { run: { select: { testCase: { select: { name: true } } } } } },
      },
      take: 5000,
    });
    const m = new Map<string, { test: string; step: string; n: number }>();
    for (const r of rows) {
      const test = r.runResult.run.testCase.name;
      const k = `${test}\u0000${r.description}`;
      const x = m.get(k) ?? { test, step: r.description, n: 0 };
      x.n++;
      m.set(k, x);
    }
    return table(
      ['Test', 'Step', 'Times healed'],
      [...m.values()]
        .sort((a, b) => b.n - a.n)
        .slice(0, 10)
        .map((x) => [x.test, x.step, String(x.n)]),
      'No locators needed healing in this period.',
    );
  },
  async failuresByCause(c) {
    const rows = await c.prisma.stepResult.findMany({
      where: { status: 'FAILED', error: { not: null }, runResult: { run: runWhere(c) } },
      select: { error: true },
      take: 5000,
    });
    const m = new Map<string, number>();
    for (const r of rows) m.set(causeOf(r.error!), (m.get(causeOf(r.error!)) ?? 0) + 1);
    return table(
      ['Cause', 'Failed steps'],
      [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, String(n)]),
      'No failed steps in this period.',
    );
  },
  async apiResponseTimes(c) {
    const rows = await c.prisma.stepResult.findMany({
      where: { api: { not: null as never }, runResult: { run: runWhere(c) } },
      select: { api: true },
      take: 5000,
    });
    const m = new Map<string, number[]>();
    for (const r of rows) {
      const a = r.api as {
        request?: { method?: string; url?: string };
        durationMs?: number;
      } | null;
      if (!a?.request?.url || typeof a.durationMs !== 'number') continue;
      let path = a.request.url;
      try {
        path = new URL(a.request.url).pathname;
      } catch {
        /* keep the text as it is */
      }
      const k = `${a.request.method ?? ''} ${path}`.trim();
      m.set(k, [...(m.get(k) ?? []), a.durationMs]);
    }
    return table(
      ['Request', 'Calls', 'Average', 'Slowest'],
      [...m.entries()]
        .map(([k, v]) => ({
          k,
          avg: v.reduce((s, x) => s + x, 0) / v.length,
          max: Math.max(...v),
          n: v.length,
        }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 10)
        .map((x) => [x.k, String(x.n), ms(x.avg), ms(x.max)]),
      'No API requests ran in this period.',
    );
  },
  async scheduleStatus(c) {
    const list = await c.prisma.schedule.findMany({
      where: {
        project: {
          organizationId: c.organizationId,
          archivedAt: null,
          ...(c.query.projectId ? { id: c.query.projectId } : {}),
        },
      },
      orderBy: { name: 'asc' },
      take: 20,
    });
    return table(
      ['Schedule', 'When', 'Last run'],
      list.map((s) => [
        s.enabled ? s.name : `${s.name} (paused)`,
        `${s.cron} ${s.timezone}`,
        s.lastRunAt ? when(s.lastRunAt) : 'Not yet',
      ]),
      'No schedules yet.',
    );
  },
};

function runWhere(c: WidgetContext, extra: Record<string, unknown> = {}) {
  return {
    project: { organizationId: c.organizationId, archivedAt: null },
    ...(c.query.projectId ? { projectId: c.query.projectId } : {}),
    ...(c.query.environmentId ? { environmentId: c.query.environmentId } : {}),
    createdAt: { gte: new Date(Date.now() - c.query.days * DAY) },
    ...extra,
  };
}
