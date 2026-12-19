import { describe, expect, it } from 'vitest';
import { ReportsService } from '../src/library/reports.service.js';
import type { RunsService } from '../src/library/runs.service.js';

const run = (results: object[], over: object = {}) =>
  ({
    testName: 'Create <order> & "pay"',
    status: 'FAILED',
    error: null,
    results,
    ...over,
  }) as never;

function service(detail: unknown, suite?: unknown) {
  const runs = {
    get: async () => detail,
    getSuiteRun: async () => suite,
  } as unknown as RunsService;
  const prisma = { artifact: { findMany: async () => [] } } as never;
  const storage = { get: async () => Buffer.alloc(0) } as never;
  return new ReportsService(runs, prisma, storage);
}

describe('JUnit report', () => {
  it('writes one test case per data row, with the failing step as the failure', async () => {
    const out = await service(
      run([
        {
          attempt: 1,
          rowLabel: 'Row 1',
          status: 'PASSED',
          durationMs: 1500,
          steps: [],
          error: null,
        },
        {
          attempt: 1,
          rowLabel: 'Row 2',
          status: 'FAILED',
          durationMs: 500,
          error: null,
          steps: [{ error: 'The response status is 500, but it should be 200.\u0001' }],
        },
      ]),
    ).runReport('u', 'abcdef123', 'junit');
    const xml = out.bytes.toString();
    expect(out.name).toBe('flowtest-run-abcdef12.xml');
    expect(xml).toContain(
      '<testsuites name="Create &lt;order&gt; &amp; &quot;pay&quot;" tests="2" failures="1" errors="0"',
    );
    expect(xml).toContain('<testcase name="Create &lt;order&gt; &amp; &quot;pay&quot; (Row 1)"');
    expect(xml).toContain('time="1.500"');
    expect(xml).toContain('<failure message="The response status is 500, but it should be 200.">');
    expect(xml).not.toContain('\u0001');
  });
  it('reports only the last attempt and marks broken runs as errors', async () => {
    const out = await service(
      run(
        [
          {
            attempt: 1,
            rowLabel: null,
            status: 'FAILED',
            durationMs: 10,
            steps: [],
            error: 'first try',
          },
          {
            attempt: 2,
            rowLabel: null,
            status: 'ERROR',
            durationMs: 20,
            steps: [],
            error: 'worker down',
          },
        ],
        { status: 'ERROR' },
      ),
    ).runReport('u', 'r1', 'junit');
    const xml = out.bytes.toString();
    expect(xml).toContain('tests="1" failures="0" errors="1"');
    expect(xml).toContain('<error message="worker down">');
    expect(xml).not.toContain('first try');
  });
  it('writes a suite run as one test case per test', async () => {
    const out = await service(undefined, {
      name: 'Orders',
      runs: [
        {
          testName: 'a',
          status: 'PASSED',
          error: null,
          startedAt: '2026-01-01T00:00:00Z',
          finishedAt: '2026-01-01T00:00:02Z',
        },
        { testName: 'b', status: 'CANCELLED', error: null, startedAt: null, finishedAt: null },
      ],
    }).suiteRunReport('u', 'sr1', 'junit');
    const xml = out.bytes.toString();
    expect(xml).toContain('tests="2" failures="0" errors="0" skipped="1"');
    expect(xml).toContain('classname="Orders" time="2.000"');
    expect(xml).toContain('<skipped/>');
  });
});
