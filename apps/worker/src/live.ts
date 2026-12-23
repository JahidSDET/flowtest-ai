import { describeStep } from '@flowtest/test-format';
import {
  startLive,
  type LiveHandle,
  type LiveInput,
  type LiveOptions,
} from '@flowtest/playwright-adapter';
import { VIEWPORT_SIZES, phoneOf, type VIEWPORTS } from '@flowtest/contracts';
import { targetGuard } from '@flowtest/server-kit';
import type { Deps } from './execute.js';

/** A problem with a plain-language message and the HTTP status the API should answer with. */
export class LiveError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 429 | 502,
  ) {
    super(message);
  }
}

export type LiveEvent =
  | { event: 'frame'; data: string }
  | { event: 'info'; data: { url: string; title: string } }
  | { event: 'steps'; data: { id: string; text: string }[] }
  | { event: 'closed'; data: { reason: string } };

type Session = {
  id: string;
  projectId: string;
  /** False when the project turned step screenshots off. */
  screenshots: boolean;
  handle: LiveHandle;
  lastSeq: number;
  steps: { id: string; text: string }[];
  info: { url: string; title: string };
  frame: string | null;
  listeners: Set<(e: LiveEvent) => void>;
  startedAt: number;
  lastActive: number;
  /** When the last viewer left, or null while someone is watching. */
  unwatchedSince: number | null;
  /** Steps are stored one at a time, in the order they happened. */
  chain: Promise<unknown>;
  closed: boolean;
};

type StartLive = (o: LiveOptions) => Promise<LiveHandle>;

const line = (step: unknown) => {
  try {
    return describeStep(step as never);
  } catch {
    return 'Step';
  }
};

/** The recorder browsers on this worker. Steps go straight into the same Recording tables the Chrome extension fills. */
export class LiveRecorder {
  private readonly sessions = new Map<string, Session>();
  private readonly starting = new Set<string>();

  constructor(
    private readonly deps: Deps,
    private readonly injectScript: string,
    private readonly start: StartLive = startLive,
  ) {}

  get count() {
    return this.sessions.size + this.starting.size;
  }

  async open(recordingId: string, size: keyof typeof VIEWPORT_SIZES | (typeof VIEWPORTS)[number]) {
    const { env, prisma } = this.deps;
    if (this.sessions.has(recordingId) || this.starting.has(recordingId)) {
      throw new LiveError('This recording is already open.', 409);
    }
    if (this.count >= env.LIVE_MAX_SESSIONS) {
      throw new LiveError(
        `The recorder is busy (${env.LIVE_MAX_SESSIONS} recordings are open on this worker). Finish one or try again in a few minutes.`,
        429,
      );
    }
    const rec = await prisma.recording.findUnique({ where: { id: recordingId } });
    if (!rec) throw new LiveError('That recording was not found.', 404);
    if (rec.status !== 'RECORDING' || rec.lastSeq !== 0) {
      throw new LiveError('This recording has already started. Start a new one.', 409);
    }
    const project = await prisma.project.findUnique({
      where: { id: rec.projectId },
      select: { captureScreenshots: true },
    });
    this.starting.add(recordingId);
    const s: Session = {
      id: recordingId,
      projectId: rec.projectId,
      screenshots: project?.captureScreenshots ?? true,
      handle: undefined as never,
      lastSeq: 0,
      steps: [],
      info: { url: rec.startUrl, title: '' },
      frame: null,
      listeners: new Set(),
      startedAt: Date.now(),
      lastActive: Date.now(),
      unwatchedSince: Date.now(),
      chain: Promise.resolve(),
      closed: false,
    };
    const viewport = VIEWPORT_SIZES[size];
    try {
      const guard = targetGuard({
        blockPrivate: env.BLOCK_PRIVATE_TARGETS,
        allowHosts: env.TARGET_ALLOW_HOSTS,
      });
      const refused = await guard(rec.startUrl);
      if (refused) throw new Error(refused);
      s.handle = await this.start({
        startUrl: rec.startUrl,
        checkUrl: guard,
        viewport,
        ...(phoneOf(size) ? { phone: phoneOf(size)!.name } : {}),
        injectScript: this.injectScript,
        allowedHosts: env.LIVE_ALLOWED_HOSTS,
        headless: env.HEADLESS,
        ...(env.FLOWTEST_BROWSER_PATH ? { executablePath: env.FLOWTEST_BROWSER_PATH } : {}),
        onStep: (step, capture) => this.record(s, step, capture),
        onFrame: (jpeg) => {
          s.frame = jpeg.toString('base64');
          this.emit(s, { event: 'frame', data: s.frame });
        },
        onInfo: (info) => {
          s.info = info;
          this.emit(s, { event: 'info', data: info });
        },
        onClose: () =>
          void this.close(recordingId, 'The browser stopped. Your steps so far are saved.'),
      });
    } catch (e) {
      throw new LiveError(
        e instanceof Error ? e.message : 'The recorder browser could not start.',
        502,
      );
    } finally {
      this.starting.delete(recordingId);
    }
    this.sessions.set(recordingId, s);
    return { width: viewport.width, height: viewport.height };
  }

  private emit(s: Session, e: LiveEvent) {
    for (const l of s.listeners) l(e);
  }

  /** Stores one step (and its screenshot) as the next event of the recording. */
  private record(
    s: Session,
    draft: Record<string, unknown>,
    capture: () => Promise<Buffer | null>,
  ) {
    if (s.closed) return;
    s.lastActive = Date.now();
    const seq = ++s.lastSeq;
    const id = `s${seq}`;
    const step = { id, ...draft };
    s.steps.push({ id, text: line(step) });
    this.emit(s, { event: 'steps', data: s.steps });
    const shot = s.screenshots ? capture().catch(() => null) : Promise.resolve(null);
    s.chain = s.chain
      .then(async () => {
        await this.deps.prisma.$transaction([
          this.deps.prisma.recordingEvent.create({
            data: { recordingId: s.id, seq, op: 'add', step: step as never },
          }),
          this.deps.prisma.recording.update({ where: { id: s.id }, data: { lastSeq: seq } }),
        ]);
        const bytes = await shot;
        if (!bytes) return;
        const key = await this.deps.storage.put(bytes, 'jpg');
        await this.deps.prisma.artifact.create({
          data: {
            projectId: s.projectId,
            kind: 'screenshot',
            recordingId: s.id,
            stepId: id,
            storageKey: key,
            contentType: 'image/jpeg',
            bytes: bytes.length,
          },
        });
      })
      .catch((e: unknown) =>
        this.deps.log.error(
          { err: e instanceof Error ? e.message : String(e) },
          'live step not saved',
        ),
      );
  }

  private get(id: string) {
    const s = this.sessions.get(id);
    if (!s || s.closed) {
      throw new LiveError(
        'This recorder browser is closed. Save what you recorded, or start again.',
        404,
      );
    }
    return s;
  }

  has(id: string) {
    return this.sessions.has(id);
  }

  /** Watches a session. The first events describe where it stands now. */
  subscribe(id: string, fn: (e: LiveEvent) => void): () => void {
    const s = this.get(id);
    s.listeners.add(fn);
    s.unwatchedSince = null;
    fn({ event: 'steps', data: s.steps });
    fn({ event: 'info', data: s.info });
    if (s.frame) fn({ event: 'frame', data: s.frame });
    return () => {
      s.listeners.delete(fn);
      if (s.listeners.size === 0) s.unwatchedSince = Date.now();
    };
  }

  async input(id: string, i: LiveInput | { kind: 'undo' }) {
    const s = this.get(id);
    s.lastActive = Date.now();
    if (i.kind === 'undo') {
      const last = s.steps.pop();
      if (!last) return;
      const seq = ++s.lastSeq;
      this.emit(s, { event: 'steps', data: s.steps });
      s.chain = s.chain
        .then(() =>
          this.deps.prisma.$transaction([
            this.deps.prisma.recordingEvent.create({
              data: { recordingId: s.id, seq, op: 'undo' },
            }),
            this.deps.prisma.recording.update({ where: { id: s.id }, data: { lastSeq: seq } }),
          ]),
        )
        .catch(() => undefined);
      return;
    }
    try {
      await s.handle.input(i);
    } catch (e) {
      throw new LiveError(e instanceof Error ? e.message : 'That did not work.', 400);
    }
  }

  async close(id: string, reason: string) {
    const s = this.sessions.get(id);
    if (!s || s.closed) return;
    s.closed = true;
    this.sessions.delete(id);
    this.emit(s, { event: 'closed', data: { reason } });
    await s.chain.catch(() => undefined);
    await s.handle.close().catch(() => undefined);
  }

  /** Closes browsers nobody is using, or whose recording was saved or thrown away. */
  async sweep(now = Date.now()) {
    const { env, prisma } = this.deps;
    for (const s of [...this.sessions.values()]) {
      if (now - s.lastActive > env.LIVE_IDLE_MINUTES * 60_000) {
        await this.close(
          s.id,
          'The recorder closed after being idle. Your steps so far are saved.',
        );
      } else if (now - s.startedAt > env.LIVE_MAX_MINUTES * 60_000) {
        await this.close(
          s.id,
          'This recording reached the time limit. Your steps so far are saved.',
        );
      } else if (s.unwatchedSince !== null && now - s.unwatchedSince > 120_000) {
        await this.close(
          s.id,
          'Nobody was watching, so the recorder closed. Your steps so far are saved.',
        );
      } else {
        const rec = await prisma.recording.findUnique({
          where: { id: s.id },
          select: { status: true },
        });
        if (!rec || rec.status !== 'RECORDING') await this.close(s.id, 'The recording ended.');
      }
    }
  }

  async closeAll() {
    for (const id of [...this.sessions.keys()]) await this.close(id, 'The worker is restarting.');
  }
}
