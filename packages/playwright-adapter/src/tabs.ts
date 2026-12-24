import type { BrowserContext, Page } from '@playwright/test';

/**
 * The tabs and windows of one browser context, and which of them the steps act on.
 * A tab that a click opens is noted as soon as it appears, so "switch to the newest tab" never misses it.
 */
export class Tabs {
  /** Open tabs, oldest first. */
  private readonly open: Page[] = [];
  /** The tabs that were current before each switch, so closing a tab can go back. */
  private readonly back: Page[] = [];
  current: Page;

  constructor(
    context: BrowserContext,
    first: Page,
    /** Called for every tab that opens, the first one included, and again when the current tab changes. */
    private readonly hooks: { opened(page: Page): void; switched(page: Page): void },
  ) {
    this.current = first;
    this.add(first);
    context.on('page', (p) => this.add(p));
  }

  private add(page: Page) {
    if (this.open.includes(page)) return;
    this.open.push(page);
    page.on('close', () => {
      const i = this.open.indexOf(page);
      if (i >= 0) this.open.splice(i, 1);
    });
    this.hooks.opened(page);
  }

  private use(page: Page) {
    if (page !== this.current) this.back.push(this.current);
    this.current = page;
    this.hooks.switched(page);
  }

  /** Waits for the tab to exist (up to `timeout`), makes it current and brings it to the front. */
  async switchTo(which: 'newest' | 'first', urlContains: string | undefined, timeout: number) {
    const until = Date.now() + timeout;
    const find = (): Page | undefined => {
      if (urlContains) return [...this.open].reverse().find((p) => p.url().includes(urlContains));
      if (which === 'first') return this.open[0];
      const last = this.open.at(-1);
      return last !== this.current ? last : undefined;
    };
    let page = find();
    while (!page && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 100));
      page = find();
    }
    if (!page) {
      throw new Error(
        urlContains
          ? `No open tab has an address that contains "${urlContains}". Check the text, or that the click before this step really opens the tab.`
          : which === 'first'
            ? 'The first tab is already closed. Remove this step, or keep that tab open.'
            : 'No new tab or window opened. Put this step right after the click that opens it, and check that the click opens a tab.',
      );
    }
    await page.waitForLoadState('domcontentloaded', { timeout: Math.max(1, until - Date.now()) });
    await page.bringToFront().catch(() => undefined);
    this.use(page);
  }

  /** Closes the current tab and goes back to the tab before it. */
  async close() {
    if (this.open.length < 2)
      throw new Error('Only one tab is open, so it cannot be closed. Remove this step.');
    const closing = this.current;
    await closing.close();
    let next: Page | undefined;
    while (this.back.length && !next) {
      const p = this.back.pop()!;
      if (!p.isClosed()) next = p;
    }
    next ??= this.open.find((p) => p !== closing && !p.isClosed());
    if (!next) throw new Error('No other tab is open after closing this one.');
    this.current = next;
    this.hooks.switched(next);
    await next.bringToFront().catch(() => undefined);
  }

  get count() {
    return this.open.length;
  }
}
