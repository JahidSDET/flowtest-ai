import type { CDPSession, Page } from '@playwright/test';

/** What a person watching a run receives. */
export type WatchEvent =
  | { event: 'frame'; data: string }
  | { event: 'info'; data: { url: string; title: string } }
  /** Nothing to show right now: the run is queued, between data rows, or in a browser that cannot be shown. */
  | { event: 'status'; data: { state: 'waiting' | 'unsupported' | 'api-only'; message: string } }
  | { event: 'closed'; data: { reason: string } };

export class WatchError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 429 | 503,
  ) {
    super(message);
  }
}

type Entry = {
  listeners: Set<(e: WatchEvent) => void>;
  page?: Page;
  cdp?: CDPSession;
  frame?: string;
  last: number;
  timer?: NodeJS.Timeout;
  newest?: string;
};

const FRAME_GAP_MS = 120;

/**
 * Lets people watch the browser of a run. Pictures are taken only while someone is watching, so a
 * run nobody watches costs nothing extra. Watching is look-only: no input goes back to the page.
 */
export class RunWatcher {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly enabled: boolean,
    private readonly maxViewers: number,
  ) {}

  get viewers() {
    let n = 0;
    for (const e of this.entries.values()) n += e.listeners.size;
    return n;
  }

  private entry(runId: string) {
    let e = this.entries.get(runId);
    if (!e) {
      e = { listeners: new Set(), last: 0 };
      this.entries.set(runId, e);
    }
    return e;
  }

  private emit(e: Entry, ev: WatchEvent) {
    for (const l of e.listeners) l(ev);
  }

  /** The worker has a page to show for this run (called for each data row). */
  attach(runId: string, page: Page, chromium: boolean) {
    if (!this.enabled) return;
    const e = this.entry(runId);
    e.page = page;
    e.frame = undefined;
    if (!chromium) {
      this.emit(e, {
        event: 'status',
        data: {
          state: 'unsupported',
          message: 'Watching live works with Chromium and Edge. This run uses another browser.',
        },
      });
      return;
    }
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) void this.sendInfo(e, page);
    });
    if (e.listeners.size > 0) void this.startScreencast(e, page);
  }

  /** The page closes (end of a data row or of the run). */
  detach(runId: string, page: Page) {
    const e = this.entries.get(runId);
    if (!e || e.page !== page) return;
    void this.stopScreencast(e);
    e.page = undefined;
    e.frame = undefined;
    this.emit(e, {
      event: 'status',
      data: { state: 'waiting', message: 'Waiting for the next page to open.' },
    });
  }

  /** The run is over: tell the watchers and forget it. */
  end(runId: string, reason: string) {
    const e = this.entries.get(runId);
    if (!e) return;
    void this.stopScreencast(e);
    this.emit(e, { event: 'closed', data: { reason } });
    this.entries.delete(runId);
  }

  subscribe(runId: string, fn: (e: WatchEvent) => void): () => void {
    if (!this.enabled) {
      throw new WatchError('Watching live is turned off on this install.', 503);
    }
    if (this.viewers >= this.maxViewers) {
      throw new WatchError(
        `Too many people are watching runs right now (${String(this.maxViewers)}). Try again in a minute.`,
        429,
      );
    }
    const e = this.entry(runId);
    e.listeners.add(fn);
    if (e.page && !e.cdp) void this.startScreencast(e, e.page);
    else if (!e.page) {
      fn({
        event: 'status',
        data: { state: 'waiting', message: 'Waiting for the test to open its browser.' },
      });
    }
    if (e.frame) fn({ event: 'frame', data: e.frame });
    return () => {
      e.listeners.delete(fn);
      if (e.listeners.size === 0) {
        void this.stopScreencast(e);
        // A run that never started has nothing to keep.
        if (!e.page) this.entries.delete(runId);
      }
    };
  }

  private async sendInfo(e: Entry, page: Page) {
    if (e.listeners.size === 0) return;
    this.emit(e, {
      event: 'info',
      data: { url: page.url(), title: await page.title().catch(() => '') },
    });
  }

  private async startScreencast(e: Entry, page: Page) {
    if (e.cdp) return;
    try {
      const cdp = await page.context().newCDPSession(page);
      e.cdp = cdp;
      cdp.on('Page.screencastFrame', (f) => {
        void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
        const wait = e.last + FRAME_GAP_MS - Date.now();
        if (wait <= 0) {
          e.last = Date.now();
          e.frame = f.data;
          this.emit(e, { event: 'frame', data: f.data });
        } else {
          e.newest = f.data;
          e.timer ??= setTimeout(() => {
            e.timer = undefined;
            if (e.newest && e.cdp) {
              e.last = Date.now();
              e.frame = e.newest;
              this.emit(e, { event: 'frame', data: e.newest });
            }
            e.newest = undefined;
          }, wait);
        }
      });
      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 50,
        maxWidth: 1280,
        maxHeight: 960,
        everyNthFrame: 1,
      });
      await this.sendInfo(e, page);
    } catch {
      e.cdp = undefined; // the page closed while starting
    }
  }

  private async stopScreencast(e: Entry) {
    const cdp = e.cdp;
    e.cdp = undefined;
    if (e.timer) clearTimeout(e.timer);
    e.timer = undefined;
    e.newest = undefined;
    if (cdp) {
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      await cdp.detach().catch(() => undefined);
    }
  }
}
