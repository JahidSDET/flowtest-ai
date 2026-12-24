import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDemoServer } from '../demo/server.mjs';
import { sampleExport } from './fixtures.js';
import { runTest, videoSize, type RowEvent, type RunHooks, type StepEvent } from './run.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';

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

describe.skipIf(noBrowser).each(testBrowsers)('runTest (real browser): %s', (browser) => {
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
    browser,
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

  it('keeps a video of a failed pass, and of a passing one only when asked', async () => {
    const bad = recorder();
    await runTest(input('wrong-pass'), bad.hooks);
    const webm = bad.rows[0]!.video!;
    expect(webm.length).toBeGreaterThan(1000);
    expect(webm.subarray(0, 4).toString('hex')).toBe('1a45dfa3'); // the webm/Matroska header
    const quiet = recorder();
    await runTest(input('demo-pass'), quiet.hooks);
    expect(quiet.rows[0]!.video).toBeUndefined();
    const loud = recorder();
    await runTest(input('demo-pass', { video: 'always' }), loud.hooks);
    expect(loud.rows[0]!.video?.length).toBeGreaterThan(1000);
    const off = recorder();
    await runTest(input('wrong-pass', { video: 'off' }), off.hooks);
    expect(off.rows[0]!.video).toBeUndefined();
  }, 60_000);

  it('scales videos down to at most 960 pixels wide', () => {
    expect(videoSize({ width: 1920, height: 1080 })).toEqual({ width: 960, height: 540 });
    expect(videoSize({ width: 390, height: 844 })).toEqual({ width: 390, height: 844 });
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

  describe('If and Repeat blocks', () => {
    const step = (id: string, type: string, rest: object = {}) => ({ id, type, ...rest });
    const run = async (steps: object[]) => {
      const r = recorder();
      const test = {
        name: 'blocks',
        definition: { schemaVersion: 4, steps: steps as never },
        dataTable: null,
      };
      const out = await runTest({ ...input('x'), test: test as never }, r.hooks);
      return { out, r };
    };
    const target = (name: string) => ({ locators: [{ kind: 'label', value: name }] });

    it('runs the matching branch and skips the other', async () => {
      const { out, r } = await run([
        step('a', 'setVariable', { name: 'n', value: '1' }),
        step('b', 'if', { condition: { kind: 'variableEquals', name: 'n', text: '1' } }),
        step('c', 'setVariable', { name: 'hit', value: 'then' }),
        step('d', 'else'),
        step('e', 'setVariable', { name: 'hit', value: 'else' }),
        step('f', 'end'),
      ]);
      expect(out.status).toBe('PASSED');
      const status = Object.fromEntries(r.steps.map((s) => [s.step.id, s.status]));
      expect(status).toMatchObject({ c: 'PASSED', e: 'SKIPPED' });
    });

    it('repeats a block the given number of times', async () => {
      const { out, r } = await run([
        step('a', 'repeat', { times: 3 }),
        step('b', 'setVariable', { name: 'x', value: 'y' }),
        step('c', 'end'),
      ]);
      expect(out.status).toBe('PASSED');
      expect(r.steps.filter((s) => s.step.id === 'b')).toHaveLength(3);
    });

    it('rejects blocks that do not match', async () => {
      const { out, r } = await run([
        step('a', 'if', { condition: { kind: 'variableEquals', name: 'n', text: '' } }),
      ]);
      expect(out.status).toBe('FAILED');
      expect(r.rows[0]!.error).toContain('never closed');
    });

    it('checks not visible and element counts', async () => {
      const { out } = await run([
        step('n', 'navigate', { url: '{{baseUrl}}/login' }),
        step('a', 'assertHidden', { target: target('No such field') }),
        step('b', 'assertCount', { target: target('Email'), compare: 'equals', count: 1 }),
        step('c', 'assertCount', { target: target('Email'), compare: 'atLeast', count: 1 }),
        step('d', 'assertCount', { target: target('Email'), compare: 'atMost', count: 1 }),
      ]);
      expect(out.status).toBe('PASSED');
      const bad = await run([
        step('n', 'navigate', { url: '{{baseUrl}}/login' }),
        step('a', 'assertCount', { target: target('Email'), compare: 'equals', count: 4 }),
      ]);
      expect(bad.out.status).toBe('FAILED');
    });

    it('saves a value from the page, keeps it for other tests on request and notes it in the report', async () => {
      const saved: { name: string; value: string; secret: boolean }[] = [];
      const r = recorder();
      r.hooks.saveGlobalValue = async (e) => void saved.push(e);
      const test = {
        name: 'save',
        definition: {
          schemaVersion: 4,
          steps: [
            step('n', 'navigate', { url: '{{baseUrl}}/login' }),
            step('f', 'fill', { target: target('Email'), value: 'order-42-x' }),
            step('s', 'saveValue', {
              target: target('Email'),
              name: 'orderNumber',
              source: 'value',
              keep: { mode: 'pattern', text: 'order-(\\d+)', endText: '' },
              saveGlobal: true,
              secret: false,
            }),
            step('t', 'saveValue', {
              target: target('Email'),
              name: 'hidden',
              source: 'value',
              saveGlobal: false,
              secret: true,
            }),
            step('m', 'addNote', { text: 'Order created: {{orderNumber}} / {{hidden}}' }),
            step('c', 'assertValue', { target: target('Email'), value: 'order-42-x' }),
          ] as never,
        },
        dataTable: null,
      };
      const out = await runTest({ ...input('x'), test: test as never }, r.hooks);
      expect(out.status).toBe('PASSED');
      expect(saved).toEqual([{ name: 'orderNumber', value: '42', secret: false }]);
      const text = Object.fromEntries(r.steps.map((x) => [x.step.id, x.description]));
      expect(text.s).toBe('Saved "42" as 42 (also for other tests)');
      expect(text.t).toBe('Saved "***" as ••••');
      expect(text.m).toBe('Note: Order created: 42 / ***');
    });

    it('takes a part from a longer text with Extract part of text', async () => {
      const saved: { name: string; value: string; secret: boolean }[] = [];
      const r = recorder();
      r.hooks.saveGlobalValue = async (e) => void saved.push(e);
      const test = {
        name: 'extract',
        definition: {
          schemaVersion: 4,
          steps: [
            step('a', 'setVariable', {
              name: 'message',
              value: 'Here is the order number 555 for you',
            }),
            step('b', 'extractText', {
              source: '{{message}}',
              name: 'orderNo',
              keep: { mode: 'after', text: 'order number', endText: '' },
              whenMissing: 'fail',
              saveGlobal: true,
              secret: false,
            }),
            step('c', 'extractText', {
              source: '{{message}}',
              name: 'num',
              keep: { mode: 'number', text: '', endText: '' },
              whenMissing: 'fail',
              saveGlobal: false,
              secret: false,
            }),
            step('d', 'extractText', {
              source: '{{message}}',
              name: 'nothing',
              keep: { mode: 'between', text: 'zzz', endText: 'qqq' },
              whenMissing: 'empty',
              saveGlobal: false,
              secret: false,
            }),
            step('e', 'addNote', { text: '[{{orderNo}}] [{{num}}] [{{nothing}}]' }),
          ] as never,
        },
        dataTable: null,
      };
      const out = await runTest({ ...input('x'), test: test as never }, r.hooks);
      expect(out.status).toBe('PASSED');
      expect(saved).toEqual([{ name: 'orderNo', value: '555 for you', secret: false }]);
      const text = Object.fromEntries(r.steps.map((x) => [x.step.id, x.description]));
      expect(text.c).toBe('Saved "555" as 555');
      expect(text.e).toBe('Note: [555 for you] [555] []');
    });

    it('shows a note left by the Playwright import as skipped, not passed', async () => {
      const r = recorder();
      const test = {
        id: 't',
        name: 'x',
        definition: {
          schemaVersion: 5,
          steps: [
            step('n', 'addNote', {
              text: 'Not imported (line 3): page.route(). Cannot block requests.',
            }),
            step('m', 'addNote', { text: 'An ordinary note' }),
          ] as never,
        },
        dataTable: null,
      };
      const out = await runTest({ ...input('x'), test: test as never }, r.hooks);
      expect(out.status).toBe('PASSED');
      const status = Object.fromEntries(r.steps.map((x) => [x.step.id, x.status]));
      expect(status).toEqual({ n: 'SKIPPED', m: 'PASSED' });
    });

    it('stops with a clear message when nothing matches', async () => {
      const { out, r } = await run([
        step('a', 'setVariable', { name: 'message', value: 'no digits here' }),
        step('b', 'extractText', {
          source: '{{message}}',
          name: 'num',
          keep: { mode: 'number', text: '', endText: '' },
          whenMissing: 'fail',
          saveGlobal: false,
          secret: false,
        }),
      ]);
      expect(out.status).toBe('FAILED');
      expect(r.rows[0]!.error).toContain('Could not find the first number');
    });

    it('explains a pattern that does not match', async () => {
      const { out, r } = await run([
        step('n', 'navigate', { url: '{{baseUrl}}/login' }),
        step('s', 'saveValue', {
          target: target('Email'),
          name: 'x',
          source: 'value',
          keep: { mode: 'pattern', text: 'zzz(\\d+)', endText: '' },
          saveGlobal: false,
          secret: false,
        }),
      ]);
      expect(out.status).toBe('FAILED');
      expect(r.rows[0]!.error).toContain('Could not find');
    });

    it('looks at the page: visible and not visible', async () => {
      const { out, r } = await run([
        step('n', 'navigate', { url: '{{baseUrl}}/login' }),
        step('a', 'if', { condition: { kind: 'visible', target: target('Email') } }),
        step('b', 'setVariable', { name: 'seen', value: 'yes' }),
        step('c', 'end'),
        step('d', 'if', { condition: { kind: 'notVisible', target: target('Email') } }),
        step('e', 'setVariable', { name: 'seen', value: 'no' }),
        step('f', 'end'),
      ]);
      expect(out.status).toBe('PASSED');
      const status = Object.fromEntries(r.steps.map((s) => [s.step.id, s.status]));
      expect(status).toMatchObject({ b: 'PASSED', e: 'SKIPPED' });
    });
  });

  describe('self-healing', () => {
    const broken = (id: string) => ({
      locators: [
        { kind: 'testId' as const, value: 'renamed-away' },
        { kind: 'label' as const, value: 'Email' },
        { kind: 'css' as const, value: 'input' },
      ],
      description: id,
    });
    const healTest = {
      name: 'heal',
      definition: {
        schemaVersion: 1,
        steps: [
          { id: 'h1', type: 'navigate' as const, url: '{{baseUrl}}/login' },
          { id: 'h2', type: 'fill' as const, target: broken('email'), value: 'a@b.test' },
          { id: 'h3', type: 'fill' as const, target: broken('email'), value: 'a@b.test' },
        ],
      },
    };
    const go = (healing: 'off' | 'suggest' | 'heal') =>
      runTest(
        { ...input('x'), test: healTest, healing, healAfterMs: 200 },
        (r0 = recorder()).hooks,
      );
    let r0 = recorder();

    it('uses the next locator that finds one element and reports it', async () => {
      const out = await go('heal');
      expect(out.status).toBe('PASSED');
      const heals = r0.steps.flatMap((s) => s.heals ?? []);
      expect(heals).toHaveLength(2);
      expect(heals[0]).toMatchObject({
        stepId: 'h2',
        from: { kind: 'testId', value: 'renamed-away' },
        to: { kind: 'label', value: 'Email' },
        applied: true,
      });
    });
    it('only suggests when asked to, and the step fails as it would without healing', async () => {
      const out = await go('suggest');
      expect(out.status).toBe('FAILED');
      const first = r0.steps.find((s) => s.step.id === 'h2')!;
      expect(first.heals?.[0]).toMatchObject({ applied: false, to: { kind: 'label' } });
    });
    it('does nothing when switched off', async () => {
      const out = await go('off');
      expect(out.status).toBe('FAILED');
      expect(r0.steps.flatMap((s) => s.heals ?? [])).toHaveLength(0);
    });
    it('never heals a check: the replacement is only reported and the step fails', async () => {
      const test = {
        name: 'assert',
        definition: {
          schemaVersion: 1,
          steps: [
            { id: 'c0', type: 'navigate' as const, url: '{{baseUrl}}/login' },
            { id: 'c1', type: 'assertVisible' as const, target: broken('email') },
          ],
        },
      };
      const rec = recorder();
      const out = await runTest({ ...input('x'), test, healAfterMs: 200 }, rec.hooks);
      expect(out.status).toBe('FAILED');
      expect(rec.steps[1]!.heals?.[0]).toMatchObject({ stepId: 'c1', applied: false });
    });
    it('rejects a replacement that is a different element than the recorded one', async () => {
      const test = {
        name: 'wrong element',
        definition: {
          schemaVersion: 1,
          steps: [
            { id: 'w0', type: 'navigate' as const, url: '{{baseUrl}}/login' },
            {
              id: 'w1',
              type: 'click' as const,
              // Recorded as a "Sign out" button; the page only has a "Sign in" button.
              target: {
                description: '"Sign out" button',
                locators: [
                  { kind: 'testId' as const, value: 'gone' },
                  { kind: 'role' as const, value: 'button', name: 'Sign out' },
                  { kind: 'css' as const, value: 'button' },
                ],
              },
            },
          ],
        },
      };
      const rec = recorder();
      const out = await runTest({ ...input('x'), test, healAfterMs: 200 }, rec.hooks);
      expect(out.status).toBe('FAILED');
      expect(rec.steps.flatMap((s) => s.heals ?? [])).toHaveLength(0);
    });
    it('matches names case-insensitively unless exact is set', async () => {
      const test = {
        name: 'attr',
        definition: {
          schemaVersion: 1,
          steps: [
            { id: 'x0', type: 'navigate' as const, url: '{{baseUrl}}/login' },
            {
              id: 'x1',
              type: 'assertVisible' as const,
              target: { locators: [{ kind: 'role' as const, value: 'button', name: 'sign in' }] },
            },
            {
              id: 'x2',
              type: 'assertVisible' as const,
              target: {
                locators: [
                  { kind: 'role' as const, value: 'button', name: 'sign in', exact: true },
                ],
              },
            },
          ],
        },
      };
      const rec = recorder();
      const out = await runTest({ ...input('x'), test, healAfterMs: 200 }, rec.hooks);
      expect(out.status).toBe('FAILED');
      expect(rec.steps.map((s) => s.status)).toEqual(['PASSED', 'PASSED', 'FAILED']);
    });
    it('skips a locator that matches several elements', async () => {
      const test = {
        name: 'ambiguous',
        definition: {
          schemaVersion: 1,
          steps: [
            { id: 'a0', type: 'navigate' as const, url: '{{baseUrl}}/login' },
            {
              id: 'a1',
              type: 'fill' as const,
              target: {
                locators: [
                  { kind: 'testId' as const, value: 'gone' },
                  { kind: 'css' as const, value: 'input' },
                  { kind: 'label' as const, value: 'Email' },
                ],
              },
              value: 'x@y.test',
            },
          ],
        },
      };
      const rec = recorder();
      const out = await runTest({ ...input('x'), test, healAfterMs: 200 }, rec.hooks);
      expect(out.status).toBe('PASSED');
      expect(rec.steps[1]!.heals?.[0]?.to.kind).toBe('label');
    });
    it('reports healing inside a step group against the inner step', async () => {
      const groups = [
        {
          id: 'g',
          name: 'Email',
          steps: [{ id: 'in1', type: 'fill' as const, target: broken('email'), value: 'z' }],
        },
      ];
      const test = {
        name: 'group',
        definition: {
          schemaVersion: 1,
          steps: [
            { id: 'n', type: 'navigate' as const, url: '{{baseUrl}}/login' },
            { id: 'u', type: 'useStepGroup' as const, stepGroupId: 'g' },
          ],
        },
      };
      const rec = recorder();
      await runTest({ ...input('x'), test, stepGroups: groups, healAfterMs: 200 }, rec.hooks);
      expect(rec.steps[1]!.heals?.[0]).toMatchObject({ stepId: 'in1', stepGroupId: 'g' });
    });
  });
});
