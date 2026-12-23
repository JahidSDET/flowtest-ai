import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StepSchema, type Step } from '@flowtest/test-format';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sampleExport } from './fixtures.js';
import { phoneOptions, playwrightAdapter, startLive } from './index.js';
import type { Replay } from './replay.js';
import { runTest, type RunHooks, type RunTestInput, type StepEvent } from './run.js';
import { stepCode } from './steps.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';
import { TOUCH_SOURCE } from './touch-source.js';

/** Writes what the page noticed into #log, and marks the pictures and cards that are in view. */
const PAGE = `<!doctype html><title>Phone</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { margin: 0; height: 3000px }
  #log { position: fixed; bottom: 0; font-size: 10px }
  #cards { width: 300px; height: 100px; overflow-x: auto; white-space: nowrap }
  #cards div { display: inline-block; width: 280px; height: 80px }
  #slider, #own { height: 80px }
  #slider { touch-action: none }
</style>
<button id="hold">Hold me</button> <button id="twice">Tap me twice</button> <button id="menu">Menu</button>
<div id="cards" aria-label="Cards" role="list"><div>One</div><div>Two</div><div>Three</div></div>
<div id="slider" role="slider" aria-label="Slider">Slider</div>
<div id="own" role="group" aria-label="Own">Own</div>
<p id="log"></p><p id="ua"></p><p id="size"></p><p id="scrolled">top</p>
<script>
  const say = (x) => (log.textContent += x + ' ');
  const size = document.getElementById('size');
  const show = () => (size.textContent = innerWidth > innerHeight ? 'on its side' : 'upright');
  show(); addEventListener('resize', show);
  ua.textContent = navigator.userAgent + (matchMedia('(pointer: coarse)').matches ? ' finger' : ' mouse');
  let at = 0;
  hold.ontouchstart = () => (at = Date.now());
  hold.ontouchend = () => say(Date.now() - at >= 700 ? 'held' : 'short');
  hold.onclick = () => say('hold-click');
  hold.oncontextmenu = () => say('hold-menu');
  twice.ondblclick = () => say('double');
  menu.ontouchstart = () => say('menu-touch');
  menu.onclick = () => say('menu-click');
  addEventListener('scroll', () => (scrolled.textContent = scrollY > 100 ? 'down' : 'top'));
  cards.addEventListener('scroll', () => (cards.title = cards.scrollLeft > 100 ? 'moved' : 'start'));
  let x0 = 0;
  slider.onpointerdown = (e) => { x0 = e.clientX; slider.setPointerCapture(e.pointerId); };
  slider.onpointerup = (e) => say(e.clientX < x0 - 50 ? 'slid-left' : 'slid-' + (e.clientX - x0));
  let y0 = 0;
  own.addEventListener('touchstart', (e) => (y0 = e.touches[0].clientY));
  own.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  own.addEventListener('touchend', (e) => say(e.changedTouches[0].clientY < y0 ? 'own-up' : 'own-other'));
</script>`;

type Loose = Record<string, unknown>;
const role = (value: string, name: string) => ({
  locators: [{ kind: 'role' as const, value, name, exact: true }],
});
const css = (value: string) => ({ locators: [{ kind: 'css' as const, value }] });
let n = 0;
const step = (s: Loose): Step => StepSchema.parse({ id: `s${String(++n)}`, ...s });
const open = () => step({ type: 'navigate', url: '{{baseUrl}}/' });
const says = (target: object, text: string) => step({ type: 'assertText', target, text });

describe('touch steps', () => {
  it('writes plain Playwright code', () => {
    const ctx = { groupFn: () => undefined, groupName: () => undefined };
    const code = (s: Loose) => stepCode(step(s), ctx);
    expect(code({ type: 'swipe', direction: 'left', target: css('#c'), distance: 'long' })).toEqual(
      [
        '// Swipe left on the element #c (long)',
        "await swipe(page, 'left', { on: page.locator('#c'), percent: 85 });",
      ],
    );
    expect(code({ type: 'rotate', orientation: 'landscape' })[1]).toBe(
      "await rotate(page, 'landscape', 'Pixel 10');",
    );
  });

  it('exports the gestures exactly as FlowTest runs them', () => {
    const source = readFileSync(new URL('./touch.ts', import.meta.url), 'utf8');
    expect(TOUCH_SOURCE, 'Run: pnpm --filter @flowtest/playwright-adapter gen:touch').toBe(source);
  });

  it('exports a project whose default is a phone as that phone', () => {
    const files = playwrightAdapter.generate({ ...sampleExport, phone: 'iPhone 17' });
    const config = files.find((f) => f.path === 'playwright.config.ts')!.content;
    expect(config).toContain("...devices['iPhone 17'], defaultBrowserType: 'chromium',");
    const spec = files.find((f) => f.path.includes('phone'))!.content;
    expect(spec).not.toContain('test.use');
    expect(spec).toContain("rotate(page, 'landscape', 'iPhone 17')");
  });

  describe.skipIf(noBrowser || !testBrowsers.includes('chromium'))(
    'the recorder on a phone',
    () => {
      it.each([
        ['a page made for phones', '<meta name="viewport" content="width=device-width">'],
        ['a page shown zoomed out', ''],
      ])('clicks where the person points: %s', async (_name, meta) => {
        let hit = () => undefined as void;
        const clicked = new Promise<void>((r) => (hit = r));
        const server = createServer((req, res) => {
          if (req.url === '/hit') hit();
          res.writeHead(200, { 'content-type': 'text/html' });
          res.end(
            `${meta}<body style="margin:0"><button style="position:absolute;left:50%;top:0;width:50%;height:100px" onclick="fetch('/hit')">Here</button>`,
          );
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
        const { viewport } = phoneOptions('Pixel 10');
        const live = await startLive({
          startUrl: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`,
          viewport,
          phone: 'Pixel 10',
          executablePath,
          injectScript: '',
          onStep: () => undefined,
          onFrame: () => undefined,
          onInfo: () => undefined,
          onClose: () => undefined,
        });
        try {
          await live.input({ kind: 'click', x: viewport.width * 0.75, y: 20 });
          await clicked;
        } finally {
          await live.close();
          server.close();
        }
      });
    },
  );

  // Firefox cannot act as a phone.
  const browsers = testBrowsers.filter((b) => b !== 'firefox');
  // Starting a browser the first time can take longer than the usual 5 seconds.
  describe.skipIf(noBrowser).each(browsers)('real browser: %s', { timeout: 30_000 }, (browser) => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
    });
    let baseUrl = '';
    beforeAll(async () => {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    });
    afterAll(() => server.close());

    async function run(steps: Step[], more: Partial<RunTestInput> = { phone: 'Pixel 10' }) {
      const events: StepEvent[] = [];
      let replay: Buffer | undefined;
      const hooks: RunHooks = {
        stepFinished: async (e) => void events.push(e),
        rowFinished: async (e) => void (replay = e.replay),
        isCancelled: async () => false,
      };
      const outcome = await runTest(
        {
          test: { name: 'phone', definition: { schemaVersion: 2, steps } },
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
      expect(await run([open(), ...steps], more)).toMatchObject({
        status: 'PASSED',
        error: undefined,
      });

    it.each([
      ['iPhone 17', 'iPhone'],
      ['Pixel 10', 'Android'],
    ])('acts as: %s and taps instead of clicking', async (phone, agent) => {
      await passes(
        [
          says(css('#ua'), agent),
          says(css('#ua'), 'finger'),
          says(css('#size'), 'upright'),
          step({ type: 'click', target: role('button', 'Menu') }),
          says(css('#log'), 'menu-touch menu-click'),
        ],
        { phone },
      );
    });

    it('double taps, and holds without clicking', async () => {
      await passes([
        step({ type: 'doubleTap', target: role('button', 'Tap me twice') }),
        says(css('#log'), 'double'),
        step({ type: 'longPress', target: role('button', 'Hold me') }),
        step({ type: 'click', target: role('button', 'Menu') }),
        step({
          type: 'assertText',
          target: css('#log'),
          text: 'double hold-menu held menu-touch menu-click',
          match: 'equals',
        }),
      ]);
    });

    it('scrolls the page and a row of cards with a swipe', async () => {
      await passes([
        step({ type: 'swipe', direction: 'up' }),
        says(css('#scrolled'), 'down'),
        step({ type: 'swipe', direction: 'down', distance: 'long' }),
        says(css('#scrolled'), 'top'),
        step({ type: 'swipe', direction: 'left', target: css('#cards') }),
        step({ type: 'assertVisible', target: css('#cards[title=moved]') }),
        step({ type: 'swipe', direction: 'right', target: css('#cards'), distance: 'long' }),
        step({ type: 'assertVisible', target: css('#cards[title=start]') }),
      ]);
    });

    it('leaves the swipe to a page that handles it itself', async () => {
      await passes([
        step({ type: 'swipe', direction: 'left', target: role('slider', 'Slider') }),
        says(css('#log'), 'slid-left'),
        step({ type: 'swipe', direction: 'up', target: role('group', 'Own') }),
        says(css('#log'), 'own-up'),
        says(css('#scrolled'), 'top'),
      ]);
    });

    it('turns the phone', async () => {
      await passes([
        step({ type: 'rotate', orientation: 'landscape' }),
        says(css('#size'), 'on its side'),
        step({ type: 'rotate', orientation: 'portrait' }),
        says(css('#size'), 'upright'),
      ]);
    });

    it('pictures every touch step for the replay', async () => {
      const r = await run(
        [
          open(),
          step({ type: 'swipe', direction: 'left', target: css('#cards') }),
          step({ type: 'longPress', target: role('button', 'Hold me') }),
          step({ type: 'rotate', orientation: 'landscape' }),
        ],
        { phone: 'iPhone 17', trace: 'always' },
      );
      expect(r.status).toBe('PASSED');
      const replay = JSON.parse(String(r.replay)) as Replay;
      expect(replay.frames.map((f) => [f.description, f.after !== undefined, !!f.box])).toEqual([
        [`Go to ${baseUrl}/`, true, false],
        ['Swipe left on the element #cards', true, true],
        ['Press and hold the "Hold me" button for 0.8 seconds', true, true],
        ['Turn the phone to landscape', true, false],
      ]);
    });

    it('says that a touch step needs a phone', async () => {
      const r = await run([open(), step({ type: 'swipe', direction: 'up' })], {
        viewport: { width: 390, height: 844 },
      });
      expect(r.status).toBe('FAILED');
      expect(r.error).toContain('This step needs a phone');
    });
  });
});
