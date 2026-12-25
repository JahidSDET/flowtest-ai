import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api-error.js';
import type { Api, EventInput } from '../src/api.js';
import { Recorder, type Store } from '../src/recorder.js';
import type { Session } from '../src/types.js';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';
const target = (name: string) => ({
  description: name,
  locators: [{ kind: 'role' as const, value: 'button', name }],
});

/** A fake server that keeps what it was sent and can be switched off like a dropped connection. */
function fakeServer() {
  const server: {
    online: boolean;
    events: EventInput[];
    shots: string[];
    projectBlocksShots: boolean;
    finished: boolean;
    calls: number;
    api: Api;
  } = {
    online: true,
    events: [] as EventInput[],
    shots: [] as string[],
    projectBlocksShots: false,
    finished: false,
    calls: 0,
    api: {
      me: async () => ({ name: 'Dana' }),
      projects: async () => [],
      createRecording: async () => ({
        id: 'r1',
        lastSeq: 0,
        status: 'RECORDING',
        name: 'x',
        captureScreenshots: !server.projectBlocksShots,
      }),
      getRecording: async () => ({
        id: 'r1',
        lastSeq: server.events.at(-1)?.seq ?? 0,
        status: 'RECORDING',
        name: 'x',
        captureScreenshots: !server.projectBlocksShots,
      }),
      postEvents: async (_id: string, events: EventInput[]) => {
        server.calls++;
        if (!server.online) throw new TypeError('Failed to fetch');
        const last = server.events.at(-1)?.seq ?? 0;
        const fresh = events.filter((e) => e.seq > last);
        if (fresh[0] && fresh[0].seq !== last + 1) throw new ApiError(409, 'out of order');
        server.events.push(...fresh);
        return server.events.at(-1)?.seq ?? 0;
      },
      putScreenshot: async (_id: string, stepId: string) => {
        if (!server.online) throw new TypeError('Failed to fetch');
        server.shots.push(stepId);
      },
      finish: async () => {
        if (!server.online) throw new TypeError('Failed to fetch');
        server.finished = true;
        return { testId: 't1', stepCount: server.events.length, missingVariables: ['password'] };
      },
      discard: async () => undefined,
    },
  };
  return server;
}

function setup(shot: string | null = JPEG) {
  let saved: Session | null = null;
  const store: Store = {
    load: async () => (saved ? structuredClone(saved) : null),
    save: async (s) => {
      saved = s ? structuredClone(s) : null;
    },
  };
  const server = fakeServer();
  const rec = new Recorder({ api: server.api, store, screenshot: async () => shot });
  const begin = (captureScreenshots?: boolean) =>
    rec.start({
      ...(captureScreenshots === undefined ? {} : { captureScreenshots }),
      serverUrl: 'https://ft.test',
      projectId: 'p1',
      tabId: 1,
      windowId: 1,
      url: 'https://shop.test/login',
    });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    await rec.flush();
  };
  return { rec, server, begin, settle, state: () => store.load(), save: store.save };
}

describe('Recorder', () => {
  it('saves steps without screenshots when the switch is off or the project turned them off', async () => {
    const off = setup();
    await off.begin(false);
    await off.rec.addStep({ type: 'click', target: target('Sign in') });
    await off.settle();
    expect(off.server.events).toHaveLength(2);
    expect(off.server.shots).toEqual([]);
    expect((await off.state())?.captureScreenshots).toBe(false);

    const blocked = setup();
    blocked.server.projectBlocksShots = true;
    await blocked.begin(true);
    await blocked.rec.addStep({ type: 'click', target: target('Sign in') });
    await blocked.settle();
    expect(blocked.server.shots).toEqual([]);
    expect(await blocked.state()).toMatchObject({
      captureScreenshots: false,
      projectBlocksScreenshots: true,
    });
  });

  it('sends steps in order with a screenshot for each', async () => {
    const t = setup();
    await t.begin();
    await t.rec.addStep({ type: 'click', target: target('Sign in') });
    await t.settle();
    expect(t.server.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(t.server.shots).toEqual(['s1', 's2']);
    const s = (await t.state())!;
    expect(s.pending).toEqual([]);
    expect(s.shots).toEqual({});
    expect(s.steps.map((x) => x.text)).toEqual(['Go to https://shop.test/login', 'Click Sign in']);
  });

  it('keeps everything while the server is unreachable and sends it once, in order, when it is back', async () => {
    const t = setup();
    await t.begin();
    t.server.online = false;
    await t.rec.addStep({ type: 'click', target: target('A') });
    await t.rec.addStep({ type: 'click', target: target('B') });
    await t.settle();
    const offline = (await t.state())!;
    expect(offline.pending).toHaveLength(3);
    expect(offline.error).toContain('Cannot reach FlowTest');
    expect(t.server.events).toHaveLength(0);

    t.server.online = true;
    expect(await t.rec.flush()).toBe(true);
    expect(t.server.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(t.server.shots.sort()).toEqual(['s1', 's2', 's3']);
    expect((await t.state())!.error).toBeUndefined();
  });

  it('recovers when the server already has some steps (a reply was lost)', async () => {
    const t = setup(null);
    await t.begin();
    await t.settle();
    t.server.online = false;
    await t.rec.addStep({ type: 'click', target: target('A') });
    t.server.events.push({ seq: 2, op: 'add', step: { id: 's2' } as never }); // stored, but we never heard back
    t.server.online = true;
    expect(await t.rec.flush()).toBe(true);
    expect((await t.state())!.pending).toEqual([]);
    expect(t.server.events.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('undo removes the last step from the list and sends an undo event', async () => {
    const t = setup(null);
    await t.begin();
    await t.rec.addStep({ type: 'click', target: target('Oops') });
    await t.rec.undo();
    await t.settle();
    expect((await t.state())!.steps).toHaveLength(1);
    expect(t.server.events.map((e) => e.op)).toEqual(['add', 'add', 'undo']);
  });

  it('ignores steps while paused', async () => {
    const t = setup(null);
    await t.begin();
    await t.rec.setPaused(true);
    expect(await t.rec.addStep({ type: 'click', target: target('X') })).toBeUndefined();
    await t.rec.setPaused(false);
    expect(await t.rec.addStep({ type: 'click', target: target('Y') })).toBe('s2');
  });

  it('stop sends the rest and returns the test; it keeps the session when the server is down', async () => {
    const t = setup(null);
    await t.begin();
    await t.rec.addStep({ type: 'click', target: target('Go') });
    t.server.online = false;
    expect(await t.rec.stop('Login works')).toBe(false);
    const stuck = (await t.state())!;
    expect(stuck.status).toBe('recording');
    expect(stuck.error).toBeTruthy();
    t.server.online = true;
    expect(await t.rec.stop('Login works')).toBe(true);
    const done = (await t.state())!;
    expect(done.result).toEqual({ testId: 't1', stepCount: 2, missingVariables: ['password'] });
    await t.rec.dismiss();
    expect(await t.state()).toBeNull();
  });

  it('asks the person to sign in again on a 401', async () => {
    const t = setup(null);
    await t.begin();
    t.server.api.postEvents = async () => {
      throw new ApiError(401, 'Your session has ended.');
    };
    await t.rec.addStep({ type: 'click', target: target('Go') });
    await t.settle();
    expect((await t.state())!.error).toContain('Sign in to FlowTest Genius again');
  });

  it('keeps every step when several arrive at the same moment, even from separate Recorder objects', async () => {
    const t = setup(null);
    await t.begin();
    const rec2 = new Recorder({
      api: t.server.api,
      store: { load: () => t.state(), save: (x) => t.save(x) },
      screenshot: async () => null,
    });
    await Promise.all([
      t.rec.addStep({ type: 'click', target: target('A') }),
      rec2.addStep({ type: 'click', target: target('B') }),
      t.rec.addStep({ type: 'click', target: target('C') }),
    ]);
    await t.settle();
    expect(t.server.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });
});
