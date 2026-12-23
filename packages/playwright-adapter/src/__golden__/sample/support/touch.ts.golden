import { devices, type Locator, type Page } from '@playwright/test';

/**
 * Finger gestures. Playwright itself only knows a single tap.
 *
 * Chromium takes real touches through its debugging protocol, so the page scrolls and reacts as on a phone.
 * Other browsers have no such thing: there the page gets the same events a finger causes, and is scrolled
 * unless it handles the swipe itself.
 *
 * Exported projects get this file as support/touch.ts, so it may only import from @playwright/test.
 * After a change run `pnpm --filter @flowtest/playwright-adapter gen:touch`.
 */

export type SwipeDirection = 'up' | 'down' | 'left' | 'right';
interface Point {
  x: number;
  y: number;
}
const MOVES = 10;
const MOVE_MS = 16;

const inChromium = (page: Page) => page.context().browser()?.browserType().name() === 'chromium';

/** One finger on the glass, in Chromium. `whileDown` runs before it is lifted. */
async function realTouch(page: Page, path: Point[], whileDown?: () => Promise<void>) {
  const session = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Point[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await send('touchStart', [path[0]!]);
    try {
      for (const point of path.slice(1)) {
        await page.waitForTimeout(MOVE_MS);
        await send('touchMove', [point]);
      }
      await whileDown?.();
    } finally {
      await send('touchEnd', []);
    }
  } finally {
    await session.detach().catch(() => undefined);
  }
}

interface Gesture {
  /** How far the finger moves, as a part of the element: -0.6 is 60% to the left or up. */
  dx: number;
  dy: number;
  holdMs: number;
  moves: number;
  moveMs: number;
}

/** Runs inside the page: the events of one finger, for browsers that cannot be given real touches. */
async function playTouch(el: Element, g: Gesture): Promise<void> {
  const r = el.getBoundingClientRect();
  const left = Math.max(0, r.left);
  const top = Math.max(0, r.top);
  const width = Math.min(innerWidth, r.right) - left;
  const height = Math.min(innerHeight, r.bottom) - top;
  const from = { x: left + (width * (1 - g.dx)) / 2, y: top + (height * (1 - g.dy)) / 2 };
  let hit: Element = el;
  for (
    let next = document.elementFromPoint(from.x, from.y);
    next && next !== hit;
    next = hit.shadowRoot?.elementFromPoint(from.x, from.y) ?? null
  )
    hit = next;

  // Pages may ask to keep the pointer; the browser would refuse that for a pointer it does not know.
  const pointerId = 71;
  const proto = Element.prototype;
  const { setPointerCapture, releasePointerCapture } = proto;
  proto.setPointerCapture = function (id) {
    if (id !== pointerId) setPointerCapture.call(this, id);
  };
  proto.releasePointerCapture = function (id) {
    if (id !== pointerId) releasePointerCapture.call(this, id);
  };

  // WebKit makes touches and their lists in its own old way.
  type OldDocument = Document & {
    createTouch(w: Window, target: Element, id: number, pageX: number, pageY: number): Touch;
    createTouchList(...touches: Touch[]): Touch[];
  };
  const webkit = 'createTouch' in document ? (document as OldDocument) : undefined;
  const makeTouch = (x: number, y: number): Touch =>
    webkit
      ? webkit.createTouch(window, hit, 1, x + scrollX, y + scrollY)
      : new Touch({
          identifier: 1,
          target: hit,
          clientX: x,
          clientY: y,
          pageX: x + scrollX,
          pageY: y + scrollY,
        });
  const list = (touches: Touch[]) => (webkit ? webkit.createTouchList(...touches) : touches);
  const common = { bubbles: true, cancelable: true, composed: true, view: window };
  const pointer = (type: string, x: number, y: number) =>
    hit.dispatchEvent(
      new PointerEvent(type, {
        ...common,
        pointerId,
        pointerType: 'touch',
        isPrimary: true,
        clientX: x,
        clientY: y,
        buttons: type === 'pointerup' ? 0 : 1,
      }),
    );
  /** False when the page handles the gesture itself. */
  const touch = (type: string, x: number, y: number) => {
    const at = makeTouch(x, y);
    const down = list(type === 'touchend' ? [] : [at]);
    return hit.dispatchEvent(
      new TouchEvent(type, {
        ...common,
        touches: down,
        targetTouches: down,
        changedTouches: list([at]),
      }),
    );
  };
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

  /** What a finger moving this way scrolls, unless the page's styles forbid it. */
  const findScroller = (): Element | null => {
    const sideways = g.dx !== 0;
    for (let e: Element | null = hit; e; e = e.parentElement) {
      const style = getComputedStyle(e);
      const action = style.touchAction;
      if (
        action === 'none' ||
        (action.startsWith('pan-') && !action.includes(sideways ? 'pan-x' : 'pan-y'))
      )
        return null;
      const room = sideways ? e.scrollWidth > e.clientWidth : e.scrollHeight > e.clientHeight;
      if (room && /auto|scroll/.test(sideways ? style.overflowX : style.overflowY)) return e;
    }
    return document.scrollingElement;
  };

  try {
    let { x, y } = from;
    pointer('pointerdown', x, y);
    let browserScrolls = touch('touchstart', x, y);
    if (g.holdMs) {
      await wait(g.holdMs);
      // As in `longPress` below: Android opens the context menu, an iPhone does not.
      if (navigator.userAgent.includes('Android'))
        hit.dispatchEvent(
          new MouseEvent('contextmenu', { ...common, button: 2, clientX: x, clientY: y }),
        );
    }
    let scroller: Element | null = null;
    let last = { x, y };
    for (let i = 1; i <= g.moves; i++) {
      await wait(g.moveMs);
      x = from.x + (width * g.dx * i) / g.moves;
      y = from.y + (height * g.dy * i) / g.moves;
      if (!scroller) pointer('pointermove', x, y);
      const free = touch('touchmove', x, y);
      if (i === 1) {
        browserScrolls &&= free;
        scroller = browserScrolls ? findScroller() : null;
        // From here on the finger scrolls, so the page no longer hears about the pointer.
        if (scroller) pointer('pointercancel', x, y);
      }
      scroller?.scrollBy({ left: last.x - x, top: last.y - y, behavior: 'instant' });
      last = { x, y };
    }
    if (!scroller) pointer('pointerup', x, y);
    touch('touchend', x, y);
  } finally {
    proto.setPointerCapture = setPointerCapture;
    proto.releasePointerCapture = releasePointerCapture;
  }
}

/** Waits until nothing on the page has scrolled for a moment, at most two seconds. */
const scrollingStops = (page: Page) =>
  page
    .evaluate(
      () =>
        new Promise<void>((done) => {
          const finish = () => {
            removeEventListener('scroll', again, true);
            clearTimeout(quiet);
            clearTimeout(limit);
            done();
          };
          let quiet = setTimeout(finish, 150);
          const limit = setTimeout(finish, 2000);
          const again = () => {
            clearTimeout(quiet);
            quiet = setTimeout(finish, 150);
          };
          addEventListener('scroll', again, true);
        }),
    )
    // The swipe may have opened another page.
    .catch(() => undefined);

/** Two quick taps on the same spot. */
export async function doubleTap(target: Locator, options: { timeout?: number } = {}) {
  const element = await target.elementHandle(options);
  if (!element) throw new Error('The element to double tap is not on the page.');
  await target.tap({ ...options, trial: true });
  await element.evaluate((el) => {
    const w = window as Window & { flowtestDoubleTap?: boolean };
    w.flowtestDoubleTap = false;
    el.ownerDocument.addEventListener('dblclick', () => (w.flowtestDoubleTap = true), {
      capture: true,
      once: true,
    });
  });
  const box = await element.boundingBox();
  if (!box) throw new Error('The element to double tap is not visible.');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const { touchscreen } = target.page();
  await touchscreen.tap(x, y);
  await touchscreen.tap(x, y);
  // WebKit sends the two taps but leaves out the double click a real phone adds.
  await element
    .evaluate((el) => {
      const w = window as Window & { flowtestDoubleTap?: boolean };
      if (!w.flowtestDoubleTap)
        el.dispatchEvent(
          new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            composed: true,
            detail: 2,
          }),
        );
      delete w.flowtestDoubleTap;
    })
    // The first tap may have opened another page.
    .catch(() => undefined);
}

/** Holds a finger on the element, then lifts it. As on a phone, that is not a click. */
export async function longPress(
  target: Locator,
  milliseconds = 800,
  options: { timeout?: number } = {},
) {
  const page = target.page();
  const element = await target.elementHandle(options);
  if (!element) throw new Error('The element to press is not on the page.');
  await target.tap({ ...options, trial: true });
  if (!inChromium(page)) {
    await element.evaluate(playTouch, { dx: 0, dy: 0, holdMs: milliseconds, moves: 0, moveMs: 0 });
    return;
  }
  const box = await element.boundingBox();
  if (!box) throw new Error('The element to press is not visible.');
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await realTouch(page, [at], async () => {
    await page.waitForTimeout(milliseconds);
    await element
      .evaluate((el) => {
        // Android opens the context menu during the press; an iPhone sends nothing.
        if (navigator.userAgent.includes('Android')) {
          const r = el.getBoundingClientRect();
          el.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              composed: true,
              button: 2,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            }),
          );
        }
        // The emulated screen would turn the long press into a click.
        const stop = (e: Event) => {
          e.preventDefault();
          e.stopImmediatePropagation();
        };
        const names = ['mousedown', 'mouseup', 'click'];
        for (const n of names) addEventListener(n, stop, true);
        setTimeout(() => {
          for (const n of names) removeEventListener(n, stop, true);
        }, 100);
      })
      .catch(() => undefined);
  });
  await page.waitForTimeout(100);
}

/**
 * Moves a finger over the element, or over the middle of the screen. The direction is the finger's:
 * "up" scrolls down, "left" brings in what is on the right. `percent` is how much of the element it crosses.
 */
export async function swipe(
  page: Page,
  direction: SwipeDirection,
  options: { on?: Locator; percent?: number; timeout?: number } = {},
) {
  const part = (options.percent ?? 60) / 100;
  const dx = direction === 'left' ? -part : direction === 'right' ? part : 0;
  const dy = direction === 'up' ? -part : direction === 'down' ? part : 0;
  const wait = options.timeout === undefined ? {} : { timeout: options.timeout };
  if (options.on) {
    await options.on.waitFor({ state: 'visible', ...wait });
    await options.on.scrollIntoViewIfNeeded(wait);
  }
  if (!inChromium(page)) {
    const gesture = { dx, dy, holdMs: 0, moves: MOVES, moveMs: MOVE_MS };
    if (options.on) await options.on.evaluate(playTouch, gesture, wait);
    else await page.locator('html').evaluate(playTouch, gesture, wait);
    return scrollingStops(page);
  }
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const box = options.on ? await options.on.boundingBox(wait) : { x: 0, y: 0, ...size };
  if (!box) throw new Error('The element to swipe on is not visible.');
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const width = Math.min(size.width, box.x + box.width) - left;
  const height = Math.min(size.height, box.y + box.height) - top;
  const path = Array.from({ length: MOVES + 1 }, (_, i) => ({
    x: left + width / 2 + width * dx * (i / MOVES - 0.5),
    y: top + height / 2 + height * dy * (i / MOVES - 0.5),
  }));
  await realTouch(page, path);
  await scrollingStops(page);
}

/** Turns the phone. `phone` is the Playwright device name, such as "Pixel 10". */
export async function rotate(page: Page, orientation: 'portrait' | 'landscape', phone: string) {
  const device = devices[orientation === 'landscape' ? `${phone} landscape` : phone];
  if (!device) throw new Error(`Playwright does not know the phone "${phone}".`);
  await page.setViewportSize(device.viewport);
}
