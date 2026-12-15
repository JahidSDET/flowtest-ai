import { describeStep, type StepInput } from '@flowtest/test-format';
import { ApiError } from './api-error.js';
import type { Api } from './api.js';
import type { DraftStep } from '@flowtest/recorder-core';
import { S } from './strings.js';
import type { PendingEvent, Session } from './types.js';

export interface Store {
  load(): Promise<Session | null>;
  save(session: Session | null): Promise<void>;
}

export type Deps = {
  api: Api;
  store: Store;
  /** A JPEG of the recorded tab as a data URL, or null when Chrome refuses. */
  screenshot(session: Session): Promise<string | null>;
};

const BATCH = 100;

/** Plain sentence for the popup's live list. */
const line = (step: StepInput) => {
  try {
    return describeStep(step as never);
  } catch {
    return step.type;
  }
};

/**
 * The recording session. All state lives in the store, so it survives Chrome stopping the background
 * worker. Every call runs one at a time, and steps are only dropped from the queue once the server confirms them.
 */
/** Shared by every Recorder in this worker: two calls must never read and write the stored session at once. */
let chain: Promise<unknown> = Promise.resolve();

export class Recorder {
  constructor(private readonly deps: Deps) {}

  /** Runs `fn` after the calls before it. The session is saved afterwards unless `fn` ends it. */
  private run<T>(fn: (s: Session) => Promise<T>): Promise<T | undefined> {
    const next = chain.then(async () => {
      const s = await this.deps.store.load();
      if (!s) return undefined;
      const out = await fn(s);
      const current = await this.deps.store.load();
      if (current) await this.deps.store.save(s);
      return out;
    });
    chain = next.catch(() => undefined);
    return next;
  }

  get state() {
    return this.deps.store.load();
  }

  async start(p: {
    serverUrl: string;
    projectId: string;
    name?: string;
    /** The person's switch. The project can still turn screenshots off. */
    captureScreenshots?: boolean;
    tabId: number;
    windowId: number;
    url: string;
  }) {
    const rec = await this.deps.api.createRecording(p.projectId, p.url, p.name);
    const session: Session = {
      serverUrl: p.serverUrl,
      projectId: p.projectId,
      recordingId: rec.id,
      tabId: p.tabId,
      windowId: p.windowId,
      status: 'recording',
      nextSeq: 1,
      steps: [],
      pending: [],
      shots: {},
      captureScreenshots: (p.captureScreenshots ?? true) && rec.captureScreenshots,
      ...(rec.captureScreenshots ? {} : { projectBlocksScreenshots: true }),
      ...(p.name ? { name: p.name } : {}),
    };
    await this.deps.store.save(session);
    await this.addStep({ type: 'navigate', url: p.url } as never);
    return session;
  }

  /** Records one step. Returns the step id, or undefined when paused or not recording. */
  addStep(draft: DraftStep | { type: 'navigate'; url: string }): Promise<string | undefined> {
    return this.run(async (s) => {
      if (s.status !== 'recording') return undefined;
      const seq = s.nextSeq++;
      const id = `s${seq}`;
      const step = { id, ...draft } as unknown as StepInput;
      s.pending.push({ seq, op: 'add', step });
      s.steps.push({ id, text: line(step) });
      this.afterChange(s, id);
      return id;
    });
  }

  undo() {
    return this.run(async (s) => {
      const last = s.steps.pop();
      if (!last || s.status === 'stopping') return;
      delete s.shots[last.id];
      s.pending.push({ seq: s.nextSeq++, op: 'undo' });
      this.afterChange(s);
    });
  }

  setPaused(paused: boolean) {
    return this.run(async (s) => {
      if (s.status !== 'stopping') s.status = paused ? 'paused' : 'recording';
    });
  }

  /** Tries to take a screenshot for a step, then sends whatever is waiting. */
  private afterChange(s: Session, stepId?: string) {
    void (async () => {
      if (stepId && s.captureScreenshots) {
        const shot = await this.deps.screenshot(s).catch(() => null);
        if (shot) {
          await this.run(async (cur) => {
            if (cur.steps.some((x) => x.id === stepId)) cur.shots[stepId] = shot;
          });
        }
      }
      await this.flush();
    })();
  }

  /** Sends waiting steps, then waiting screenshots. Returns true when everything is stored on the server. */
  flush(): Promise<boolean> {
    return this.run(async (s) => this.send(s)).then((ok) => ok ?? true);
  }

  private async send(s: Session): Promise<boolean> {
    const { api } = this.deps;
    try {
      while (s.pending.length > 0) {
        const batch = s.pending.slice(0, BATCH);
        try {
          const last = await api.postEvents(s.recordingId, batch as never);
          s.pending = s.pending.filter((e) => e.seq > last);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 409)) throw e;
          // The server is further ahead or behind than we thought: ask where it is and carry on from there.
          const rec = await api.getRecording(s.recordingId);
          s.pending = s.pending.filter((x) => x.seq > rec.lastSeq);
          const first = s.pending[0];
          if (first && first.seq !== rec.lastSeq + 1) {
            throw new ApiError(
              409,
              'The recording is out of step with the server. Stop and record again.',
            );
          }
        }
      }
      const unsent = new Set(s.pending.map((e: PendingEvent) => ('step' in e ? e.step.id : '')));
      for (const [stepId, data] of Object.entries(s.shots)) {
        if (unsent.has(stepId)) continue;
        try {
          await api.putScreenshot(s.recordingId, stepId, await (await fetch(data)).blob());
        } catch (e) {
          // A screenshot the server refuses (too big, wrong type) is dropped; the step itself is safe.
          if (!(e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401))
            throw e;
        }
        delete s.shots[stepId];
      }
      delete s.error;
      return true;
    } catch (e) {
      s.error = explain(e);
      return false;
    }
  }

  /** Sends everything, then turns the recording into a draft test. */
  stop(name?: string) {
    return this.run(async (s) => {
      const previous = s.status;
      s.status = 'stopping';
      await this.deps.store.save(s);
      if (!(await this.send(s))) {
        s.status = previous === 'stopping' ? 'recording' : previous;
        return false;
      }
      try {
        s.result = await this.deps.api.finish(s.recordingId, name?.trim() || s.name);
        delete s.error;
        return true;
      } catch (e) {
        s.error = explain(e);
        s.status = previous === 'stopping' ? 'recording' : previous;
        return false;
      }
    });
  }

  /** Closes the finished-test card in the popup. */
  dismiss() {
    return this.run(async (s) => {
      if (s.result) await this.deps.store.save(null);
    });
  }

  discard() {
    return this.run(async (s) => {
      if (!s.result) {
        try {
          await this.deps.api.discard(s.recordingId);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 404)) {
            s.error = explain(e);
            return false;
          }
        }
      }
      await this.deps.store.save(null);
      return true;
    });
  }
}

export function explain(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return S.signInAgain;
    return S.failed(e.message);
  }
  return S.offline;
}
