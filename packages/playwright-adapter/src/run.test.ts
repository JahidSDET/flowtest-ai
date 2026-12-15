import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDemoServer } from '../demo/server.mjs';
import { sampleExport } from './fixtures.js';
import { runTest, type RowEvent, type RunHooks, type StepEvent } from './run.js';

const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const haveBrowser = existsSync(executablePath);

function recorder(cancelAfterSteps?: number) {
  const steps: StepEvent[] = [];
  const rows: RowEvent[] = [];
  const hooks: RunHooks = {
    stepFinished: async (e) => void steps.push(e),
    rowFinished: async (e) => void rows.push(e),
    isCancelled: async () => cancelAfterSteps !== undefined && steps.length >= cancelAfterSteps,
  };
  return { steps, rows, hooks };
}

describe.skipIf(!haveBrowser)('runTest (real browser)', () => {
  const server = createDemoServer();
  let baseUrl = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const input = (password: string, over = {}) => ({
    test: sampleExport.tests[0]!,
    baseUrl,
    variables: { email: 'demo@example.com', DEMO_PASSWORD: password },
    secretValues: [password],
    stepGroups: sampleExport.stepGroups,
    browser: 'chromium' as const,
    stepTimeoutMs: 2000,
    deadline: Date.now() + 60_000,
    executablePath,
    ...over,
  });

  it('passes a good test and reports every step', async () => {
    const r = recorder();
    const out = await runTest(input('demo-pass'), r.hooks);
    expect(out.status).toBe('PASSED');
    expect(r.steps.map((s) => s.status)).toEqual(Array(7).fill('PASSED'));
    expect(r.rows).toHaveLength(1);
  });

  it('fails with a plain message and a screenshot, skipping later steps', async () => {
    const r = recorder();
    const out = await runTest(input('wrong-pass'), r.hooks);
    expect(out.status).toBe('FAILED');
    const failed = r.steps.find((s) => s.status === 'FAILED')!;
    expect(failed.error).toBeTruthy();
    expect(failed.error).not.toContain('wrong-pass');
    expect(failed.screenshot?.length).toBeGreaterThan(100);
    expect(r.steps.at(-1)?.status).toBe('SKIPPED');
    // A failed pass keeps its trace (a zip file).
    expect(r.rows[0]!.trace?.subarray(0, 2).toString()).toBe('PK');
  });

  it('keeps no trace for a passing pass unless asked, and records page logs', async () => {
    const quiet = recorder();
    await runTest(input('demo-pass'), quiet.hooks);
    expect(quiet.rows[0]!.trace).toBeUndefined();
    const loud = recorder();
    await runTest(input('demo-pass', { trace: 'always' }), loud.hooks);
    expect(loud.rows[0]!.trace?.length).toBeGreaterThan(100);
    expect(Array.isArray(loud.rows[0]!.logs)).toBe(true);
  });

  it('stops when cancelled', async () => {
    const r = recorder(2);
    const out = await runTest(input('demo-pass'), r.hooks);
    expect(out.status).toBe('CANCELLED');
  });

  it('times out when past the deadline', async () => {
    const r = recorder();
    const out = await runTest(input('demo-pass', { deadline: Date.now() - 1 }), r.hooks);
    expect(out.status).toBe('TIMED_OUT');
  });

  it('runs once per data table row', async () => {
    const r = recorder();
    const test = {
      name: 'rows',
      definition: {
        schemaVersion: 1,
        steps: [{ id: 'n', type: 'navigate' as const, url: '{{baseUrl}}/login' }],
      },
      dataTable: { name: 't', columns: ['a'], rows: [{ a: '1' }, { a: '2' }] },
    };
    const out = await runTest({ ...input('x'), test }, r.hooks);
    expect(out.status).toBe('PASSED');
    expect(r.rows.map((x) => x.label)).toEqual(['Row 1', 'Row 2']);
  });
});
