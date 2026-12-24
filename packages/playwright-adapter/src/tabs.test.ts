import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StepSchema, type Step } from '@flowtest/test-format';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Replay } from './replay.js';
import { runTest, type RunHooks, type RunTestInput, type StepEvent } from './run.js';
import { stepCode } from './steps.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';

const HOME = `<!doctype html><title>Home</title>
<style>#a, #b { width: 120px; height: 60px; border: 1px solid #000; margin: 8px } #b { height: 90px }</style>
<h1>Home page</h1>
<a href="/help" target="_blank">Open help</a> <button id="win">Open window</button>
<div id="a" draggable="true">Card A</div>
<div id="b">Drop zone</div>
<p id="log"></p>
<script>
  document.getElementById('win').onclick = () => window.open('/other', '_blank');
  const a = document.getElementById('a'), b = document.getElementById('b');
  a.ondragstart = (e) => e.dataTransfer.setData('text/plain', 'a');
  b.ondragover = (e) => e.preventDefault();
  b.ondrop = (e) => { e.preventDefault(); b.textContent = 'Dropped ' + e.dataTransfer.getData('text/plain'); };
</script>`;
const page = (title: string) => `<!doctype html><title>${title}</title><h1>${title} page</h1>`;

type Loose = Record<string, unknown>;
const css = (value: string) => ({ locators: [{ kind: 'css' as const, value }] });
const text = (value: string) => ({ locators: [{ kind: 'text' as const, value, exact: true }] });
let n = 0;
const step = (s: Loose): Step => StepSchema.parse({ id: `s${String(++n)}`, ...s });
const says = (target: object, t: string) => step({ type: 'assertText', target, text: t });

describe('drag and drop and tabs: exported code', () => {
  const ctx = { groupFn: () => undefined, groupName: () => undefined };
  const code = (s: Loose) => stepCode(step(s), ctx);

  it('drags with Playwright', () => {
    expect(code({ type: 'dragDrop', target: css('#a'), to: css('#b') })).toEqual([
      '// Drag the element #a onto the element #b',
      "await page.locator('#a').dragTo(page.locator('#b'));",
    ]);
  });

  it('follows a tab by reassigning page', () => {
    const lines = code({ type: 'switchTab', which: 'newest' });
    expect(lines.join('\n')).toContain('page = found;');
    expect(code({ type: 'closeTab' }).join('\n')).toContain('await closing.close();');
  });
});

describe.skipIf(noBrowser).each(testBrowsers)(
  'real browser: %s',
  { timeout: 40_000 },
  (browser) => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/help' ? page('Help') : req.url === '/other' ? page('Other') : HOME);
    });
    let baseUrl = '';
    beforeAll(async () => {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    });
    afterAll(() => server.close());

    async function run(steps: Step[], more: Partial<RunTestInput> = {}) {
      const events: StepEvent[] = [];
      let replay: Buffer | undefined;
      const hooks: RunHooks = {
        stepFinished: async (e) => void events.push(e),
        rowFinished: async (e) => void (replay = e.replay),
        isCancelled: async () => false,
      };
      const outcome = await runTest(
        {
          test: {
            name: 'tabs',
            definition: {
              schemaVersion: 2,
              steps: [step({ type: 'navigate', url: '{{baseUrl}}/' }), ...steps],
            },
          },
          baseUrl,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser,
          stepTimeoutMs: 4000,
          deadline: Date.now() + 60_000,
          trace: 'off',
          video: 'off',
          executablePath,
          ...more,
        },
        hooks,
      );
      return { status: outcome.status, error: events.find((e) => e.error)?.error, replay };
    }
    const passes = async (steps: Step[], more?: Partial<RunTestInput>) =>
      expect(await run(steps, more)).toMatchObject({ status: 'PASSED', error: undefined });

    it('drops one element on another', async () => {
      await passes([
        step({ type: 'dragDrop', target: css('#a'), to: css('#b') }),
        says(css('#b'), 'Dropped a'),
      ]);
    });

    it('follows a link that opens a new tab, and goes back', async () => {
      await passes([
        step({ type: 'click', target: text('Open help') }),
        step({ type: 'switchTab', which: 'newest' }),
        says(css('h1'), 'Help page'),
        step({ type: 'closeTab' }),
        says(css('h1'), 'Home page'),
      ]);
    });

    it('follows a window that a script opens, and picks tabs by address', async () => {
      await passes([
        step({ type: 'click', target: text('Open help') }),
        step({ type: 'click', target: css('#win') }),
        step({ type: 'switchTab', urlContains: '/help' }),
        says(css('h1'), 'Help page'),
        step({ type: 'switchTab', which: 'newest' }),
        says(css('h1'), 'Other page'),
        step({ type: 'switchTab', which: 'first' }),
        says(css('h1'), 'Home page'),
      ]);
    });

    it('explains when no tab opened', async () => {
      const r = await run([step({ type: 'switchTab', which: 'newest' })], { stepTimeoutMs: 1500 });
      expect(r.status).toBe('FAILED');
      expect(r.error).toContain('No new tab or window opened');
    });

    it('refuses to close the only tab', async () => {
      const r = await run([step({ type: 'closeTab' })]);
      expect(r.status).toBe('FAILED');
      expect(r.error).toContain('Only one tab is open');
    });

    it('shows the new tab in the replay', async () => {
      const r = await run(
        [step({ type: 'click', target: text('Open help') }), step({ type: 'switchTab' })],
        { trace: 'always' },
      );
      expect(r.status).toBe('PASSED');
      const replay = JSON.parse(String(r.replay)) as Replay;
      expect(replay.frames.map((f) => f.description).at(-1)).toBe(
        'Switch to the newest tab or window',
      );
      expect(replay.frames.at(-1)?.after).toBeDefined();
    });
  },
);
