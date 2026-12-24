import type { Locator, Page, Request } from '@playwright/test';
import { maskForms, secretForms } from './mask.js';

/** One step of a pass, as the replay page shows it. A step inside a step group has a depth above 0. */
export interface ReplayFrame {
  /** Position of the test step this belongs to. */
  position: number;
  depth: number;
  description: string;
  status: 'PASSED' | 'FAILED';
  /** Milliseconds from the start of the pass. */
  startMs: number;
  endMs: number;
  pageUrl?: string;
  /** Index into `pictures`: the page just before the step acted, and after it ended. */
  before?: number;
  after?: number;
  /** Where the element was, as parts of the picture's width and height (0 to 1). */
  box?: { on: 'before' | 'after'; x: number; y: number; width: number; height: number };
  error?: string;
}

export interface ReplayRequest {
  /** Milliseconds from the start of the pass. */
  at: number;
  method: string;
  url: string;
  /** What asked for it: document, script, xhr, fetch, image... */
  type: string;
  status?: number;
  durationMs?: number;
  /** Why it got no answer. */
  failed?: string;
}

/** Stored as JSON next to the run. Holds no headers and no request or response bodies. */
export interface Replay {
  version: 1;
  width: number;
  height: number;
  frames: ReplayFrame[];
  /** JPEG pictures in base64. Null when it was dropped to keep the replay small. */
  pictures: (string | null)[];
  requests: ReplayRequest[];
}

/** The oldest pictures go first when a pass needs more: what matters is just before the failure. */
const MAX_PICTURE_BYTES = 6_000_000;
const MAX_FRAMES = 500;
const MAX_REQUESTS = 1000;
const MAX_TEXT = 500;
/** A page that cannot be pictured in this time is left alone; after a few of those, no more are tried. */
const PICTURE_TIMEOUT_MS = 1500;
const MAX_MISSES = 3;

/** Screenshot options that paint over these fields. */
export const cover = (fields: Locator[]) =>
  fields.length ? { mask: fields, maskColor: '#64748b' } : {};

/** Takes notes while a pass runs, so that a failed one can be replayed step by step. Never throws. */
export class ReplayRecorder {
  private readonly frames: ReplayFrame[] = [];
  private readonly pictures: (Buffer | null)[] = [];
  private readonly requests: ReplayRequest[] = [];
  /** The steps being run right now: the test step, then the ones inside its step group. */
  private readonly open: { frame: ReplayFrame; target?: Locator; url: string }[] = [];
  /** Steps that ended and wait for the next picture: it shows the page as they left it. */
  private waiting: ReplayFrame[] = [];
  private bytes = 0;
  private misses = 0;

  constructor(
    private page: Page,
    private readonly started: number,
    /** Fields a secret was typed into: covered in every picture. The runner adds to it. */
    private readonly covered: Locator[],
  ) {
    this.listen(page);
  }

  private readonly seen = new WeakMap<Request, ReplayRequest>();

  /** Notes the requests of a page; called for the test's page and for every tab that opens. */
  listen(page: Page): void {
    const seen = this.seen;
    page.on('request', (r) => {
      if (!/^https?:/i.test(r.url())) return;
      const entry = { at: this.now(), method: r.method(), url: r.url(), type: r.resourceType() };
      seen.set(r, entry);
      this.requests.push(entry);
      if (this.requests.length > MAX_REQUESTS) this.requests.shift();
    });
    page.on('response', (r) => {
      const entry = seen.get(r.request());
      if (entry) entry.status = r.status();
    });
    const ended = (r: Request) => {
      const entry = seen.get(r);
      if (!entry) return;
      entry.durationMs = this.now() - entry.at;
      const why = r.failure()?.errorText;
      if (why) entry.failed = why;
    };
    page.on('requestfinished', ended);
    page.on('requestfailed', ended);
  }

  /** The pictures show this tab from now on. */
  follow(page: Page): void {
    this.page = page;
  }

  private now() {
    return Date.now() - this.started;
  }

  /** Takes a picture and gives it to the steps that wait for one. */
  private async picture(): Promise<number | undefined> {
    const index = await this.shoot();
    if (index !== undefined) for (const f of this.waiting) f.after = index;
    this.waiting = [];
    return index;
  }

  private async shoot(): Promise<number | undefined> {
    if (this.misses >= MAX_MISSES) return undefined;
    const shot = await this.page
      .screenshot({
        type: 'jpeg',
        quality: 60,
        scale: 'css',
        caret: 'initial',
        timeout: PICTURE_TIMEOUT_MS,
        ...cover(this.covered),
      })
      .catch(() => undefined);
    if (!shot) {
      this.misses += 1;
      return undefined;
    }
    this.misses = 0;
    const last = this.pictures.length - 1;
    if (this.pictures[last]?.equals(shot)) return last;
    this.pictures.push(shot);
    this.bytes += shot.length;
    for (let i = 0; this.bytes > MAX_PICTURE_BYTES && i < last; i++) {
      this.bytes -= this.pictures[i]?.length ?? 0;
      this.pictures[i] = null;
    }
    return this.pictures.length - 1;
  }

  /** The box of an element that is on the page and inside the window, else undefined. */
  private async boxOf(target: Locator, on: 'before' | 'after'): Promise<ReplayFrame['box']> {
    if ((await target.count().catch(() => 0)) !== 1) return undefined;
    const b = await target.boundingBox({ timeout: 300 }).catch(() => null);
    const size = this.page.viewportSize();
    if (!b || !size || b.width === 0 || b.height === 0) return undefined;
    const middle = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    if (middle.x < 0 || middle.y < 0 || middle.x > size.width || middle.y > size.height)
      return undefined;
    return {
      on,
      x: b.x / size.width,
      y: b.y / size.height,
      width: b.width / size.width,
      height: b.height / size.height,
    };
  }

  /**
   * A step starts. One picture serves as "after" for a step and "before" for the next one, so a step that
   * will call `located` (or that only runs other steps) takes none here.
   */
  async begin(
    position: number,
    depth: number,
    description: string,
    pictureLater: boolean,
  ): Promise<void> {
    if (this.waiting.length && !pictureLater) await this.picture();
    const at = this.now();
    const frame: ReplayFrame = {
      position,
      depth,
      description,
      status: 'PASSED',
      startMs: at,
      endMs: at,
    };
    if (this.pictures.length) frame.before = this.pictures.length - 1;
    this.frames.push(frame);
    if (this.frames.length > MAX_FRAMES) this.frames.shift();
    this.open.push({ frame, url: this.page.url() });
  }

  /**
   * The step is about to use this element: picture the page as the step sees it. `gone`: the step expects
   * the element not to be there.
   */
  async located(target: Locator, opts: { gone: boolean }): Promise<void> {
    const step = this.open.at(-1);
    if (!step) return;
    step.target = target;
    // The step itself waits for the element; this only gives a page that is still drawing a moment.
    if (!opts.gone)
      await target
        .first()
        .waitFor({ state: 'attached', timeout: 500 })
        .catch(() => undefined);
    const box = await this.boxOf(target, 'before');
    const picture = await this.picture();
    if (picture === undefined) return;
    step.frame.before = picture;
    if (box) step.frame.box = box;
  }

  /** Call with the description to show when it is only known once the step ran. */
  async end(opts: { description?: string; error?: string; quiet?: boolean } = {}): Promise<void> {
    const step = this.open.pop();
    if (!step) return;
    const { frame, target } = step;
    frame.endMs = this.now();
    if (opts.description) frame.description = opts.description;
    if (opts.error !== undefined) {
      frame.status = 'FAILED';
      frame.error = opts.error;
    }
    frame.pageUrl = this.page.url();
    // A step that does not touch the page leaves it as it was.
    if (opts.quiet && !this.waiting.length) {
      if (this.pictures.length) frame.after = this.pictures.length - 1;
      return;
    }
    this.waiting.push(frame);
    // The element was outside the window before the step scrolled to it.
    if (target && !frame.box && step.url === frame.pageUrl) {
      const box = await this.boxOf(target, 'after');
      if (box) frame.box = box;
    }
    // A failure is pictured at once, and so is an element that may move.
    if (opts.error === undefined && frame.box?.on !== 'after') return;
    await this.picture();
    if (frame.after === undefined && frame.box?.on === 'after') delete frame.box;
  }

  /** Secrets are hidden here, at the end, so ones learned late are hidden everywhere. */
  async finish(secrets: string[]): Promise<Buffer> {
    if (this.waiting.length) await this.picture();
    const forms = secretForms(secrets);
    const text = (s: string) => maskForms(s, forms).slice(0, MAX_TEXT);
    const size = this.page.viewportSize() ?? { width: 1280, height: 720 };
    const replay: Replay = {
      version: 1,
      ...size,
      frames: this.frames.map((f) => ({
        ...f,
        description: text(f.description),
        ...(f.pageUrl === undefined ? {} : { pageUrl: text(f.pageUrl) }),
        ...(f.error === undefined ? {} : { error: text(f.error) }),
      })),
      pictures: this.pictures.map((p) => p?.toString('base64') ?? null),
      requests: this.requests.map((r) => ({ ...r, url: text(r.url) })),
    };
    return Buffer.from(JSON.stringify(replay));
  }
}
