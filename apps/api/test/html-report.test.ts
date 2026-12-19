import { describe, expect, it } from 'vitest';
import { ReportsService } from '../src/library/reports.service.js';
import type { RunsService } from '../src/library/runs.service.js';

const png = Buffer.from('iVBORw0KGgo=', 'base64');
const step = (over: object) => ({
  position: 0,
  description: 'Click <b>Save</b>',
  status: 'PASSED',
  durationMs: 1200,
  error: null,
  pageUrl: null,
  screenshotId: null,
  ...over,
});
const detail = (name: string, status: string, steps: object[]) => ({
  id: name,
  testName: name,
  status,
  kind: 'UI',
  testVersion: 1,
  browser: 'chromium',
  viewport: '1280x720',
  environmentName: null,
  createdAt: '2026-12-19T10:00:00.000Z',
  startedAt: '2026-12-19T10:00:01.000Z',
  finishedAt: '2026-12-19T10:00:09.000Z',
  error: null,
  results: [{ attempt: 1, rowLabel: null, status, durationMs: 8000, error: null, steps }],
});

function service() {
  const details: Record<string, unknown> = {
    ok: detail('Passing test', 'PASSED', [step({ screenshotId: 'a1' })]),
    bad: detail('Broken test', 'FAILED', [
      step({}),
      step({ position: 1, status: 'FAILED', error: 'Could not find "Save".', screenshotId: 'a2' }),
    ]),
  };
  const suite = {
    id: 's1',
    name: 'Smoke',
    status: 'FAILED',
    createdAt: '2026-12-19T10:00:00.000Z',
    counts: { total: 2, passed: 1, failed: 1, active: 0, other: 0 },
    runs: [
      { id: 'ok', testName: 'Passing test', status: 'PASSED' },
      { id: 'bad', testName: 'Broken test', status: 'FAILED' },
    ],
  };
  const runs = {
    get: async (_u: string, id: string) => details[id],
    getSuiteRun: async () => suite,
  } as unknown as RunsService;
  const prisma = {
    artifact: {
      findMany: async () => [
        { id: 'a1', storageKey: 'k1', contentType: 'image/png' },
        { id: 'a2', storageKey: 'k2', contentType: 'image/png' },
      ],
    },
  } as never;
  const storage = { get: async () => png } as never;
  return new ReportsService(runs, prisma, storage);
}

describe('HTML report', () => {
  it('makes one self-contained file for a run, with the screenshot inside and text escaped', async () => {
    const out = await service().runReport('u', 'bad', 'html');
    const html = out.bytes.toString('utf8');
    expect(out.type).toContain('text/html');
    expect(out.name).toBe('flowtest-run-bad.html');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('Could not find &quot;Save&quot;.');
    expect(html).toContain('Click &lt;b&gt;Save&lt;/b&gt;');
    expect(html).not.toMatch(/<script|src="http|href="http/i);
  });

  it('lists failed tests first in a suite report and shows the totals', async () => {
    const html = (await service().suiteRunReport('u', 's1', 'html')).bytes.toString('utf8');
    expect(html.indexOf('Broken test')).toBeLessThan(html.indexOf('Passing test'));
    expect(html).toContain('<b>1</b>Failed');
  });

  it('makes a suite PDF with a section for the failed test', async () => {
    const out = await service().suiteRunReport('u', 's1', 'pdf');
    expect(out.type).toBe('application/pdf');
    expect(out.bytes.subarray(0, 4).toString()).toBe('%PDF');
  });
});
