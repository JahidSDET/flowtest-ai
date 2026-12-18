import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDemoServer } from '../demo/server.mjs';
import { playwrightAdapter } from './project.js';
import { runTest, type RunHooks, type StepEvent } from './run.js';
import type { ExportCustomItem } from './types.js';

const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();

const fillEmail: ExportCustomItem = {
  id: 'c1',
  version: 2,
  name: 'Type email',
  kind: 'step',
  inputs: [{ name: 'address', label: 'Email', defaultValue: 'demo@example.com' }],
  code: `await page.getByLabel('Email').fill(inputs.address);\nlog('typed ' + inputs.address);\nsetVariable('typed', inputs.address);`,
};
const heading: ExportCustomItem = {
  id: 'c2',
  version: 1,
  name: 'Heading says',
  kind: 'check',
  inputs: [{ name: 'text', label: 'Text' }],
  code: `const h = await page.locator('h1').innerText();\nexpect(h).toContain(inputs.text);`,
};

const custom = (id: string, item: ExportCustomItem, inputs: Record<string, string> = {}) => ({
  id,
  type: 'custom' as const,
  itemId: item.id,
  version: item.version,
  name: item.name,
  kind: item.kind,
  inputs,
});

function recorder() {
  const steps: StepEvent[] = [];
  const hooks: RunHooks = {
    stepFinished: async (e) => void steps.push(e),
    rowFinished: async () => undefined,
    isCancelled: async () => false,
  };
  return { steps, hooks };
}

describe.skipIf(!existsSync(executablePath))('custom steps in a real run', () => {
  const server = createDemoServer();
  let baseUrl = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const run = async (steps: object[], items: ExportCustomItem[] = [fillEmail, heading]) => {
    const r = recorder();
    const out = await runTest(
      {
        test: {
          name: 'custom',
          definition: { schemaVersion: 5, steps: steps as never },
          dataTable: null,
        },
        baseUrl,
        variables: {},
        secretValues: [],
        stepGroups: [],
        customItems: items,
        browser: 'chromium',
        stepTimeoutMs: 3000,
        deadline: Date.now() + 60_000,
        executablePath,
      },
      r.hooks,
    );
    return { out, steps: r.steps };
  };
  const go = { id: 'g', type: 'navigate', url: '{{baseUrl}}/login' };

  it('runs a custom step and a custom check, filling defaults and variables', async () => {
    const { out, steps } = await run([
      go,
      custom('a', fillEmail, {}),
      custom('b', heading, { text: 'Sign in' }),
      { id: 'n', type: 'addNote', text: 'typed {{typed}}' },
    ]);
    expect(out.status).toBe('PASSED');
    expect(steps.map((s) => s.status)).toEqual(['PASSED', 'PASSED', 'PASSED', 'PASSED']);
  });

  it('fails a custom check with a plain message that names it', async () => {
    const { out, steps } = await run([go, custom('b', heading, { text: 'Nope' })]);
    expect(out.status).toBe('FAILED');
    const failed = steps.find((s) => s.status === 'FAILED')!;
    expect(failed.error).toMatch(/custom check "Heading says" failed/);
  });

  it('stops with a clear message when the item is not available', async () => {
    const { out, steps } = await run([go, custom('a', fillEmail)], []);
    expect(out.status).toBe('FAILED');
    expect(steps.find((s) => s.status === 'FAILED')!.error).toMatch(/not available any more/);
  });

  it('exports a custom step as a function in support/custom-steps.ts', () => {
    const files = playwrightAdapter.generate({
      projectName: 'x',
      baseUrl: 'https://example.test',
      variables: [],
      stepGroups: [],
      customItems: [fillEmail, heading],
      flowtestVersion: '0',
      tests: [
        {
          id: 't',
          name: 'uses custom',
          version: 1,
          definition: {
            schemaVersion: 5,
            steps: [
              go,
              custom('a', fillEmail, { address: '{{email}}' }),
              custom('b', heading, { text: 'Sign in' }),
            ] as never,
          },
          dataTable: null,
        },
      ],
    });
    const spec = files.find((f) => f.path.startsWith('tests/'))!.content;
    const lib = files.find((f) => f.path === 'support/custom-steps.ts')!.content;
    expect(spec).toContain("from '../support/custom-steps'");
    expect(spec).toMatch(/await customTypeEmail\(page, vars, \{ 'address': vars.email \}/);
    expect(lib).toContain('export async function customTypeEmail(');
    expect(lib).toContain('export async function customHeadingSays(');
    expect(lib).toContain("await page.getByLabel('Email').fill(inputs.address);");
  });
});
