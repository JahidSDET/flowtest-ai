import { describe, expect, it, vi } from 'vitest';
import type { Page } from '@playwright/test';
import { RunWatcher, WatchError, type WatchEvent } from '../src/watch.js';

/** A page whose CDP session sends one picture when the screencast starts. */
function fakePage() {
  const handlers: Record<string, (x: unknown) => void> = {};
  const send = vi.fn((method: string) => {
    if (method === 'Page.startScreencast')
      setTimeout(() => handlers['Page.screencastFrame']?.({ sessionId: 1, data: 'AAAA' }), 0);
    return Promise.resolve();
  });
  const cdp = {
    on: (n: string, f: (x: unknown) => void) => (handlers[n] = f),
    send,
    detach: () => Promise.resolve(),
  };
  const page = {
    context: () => ({ newCDPSession: () => Promise.resolve(cdp) }),
    on: () => undefined,
    mainFrame: () => ({}),
    url: () => 'https://example.com/',
    title: () => Promise.resolve('Example'),
  } as unknown as Page;
  return { page, send };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

describe('RunWatcher', () => {
  it('streams pictures only while someone watches', async () => {
    const w = new RunWatcher(true, 2);
    const { page, send } = fakePage();
    w.attach('r1', page, true);
    await tick();
    expect(send).not.toHaveBeenCalledWith('Page.startScreencast', expect.anything());
    const got: WatchEvent[] = [];
    const off = w.subscribe('r1', (e) => got.push(e));
    await tick();
    expect(got.some((e) => e.event === 'frame')).toBe(true);
    expect(got.some((e) => e.event === 'info')).toBe(true);
    off();
    await tick();
    expect(send).toHaveBeenCalledWith('Page.stopScreencast');
  });

  it('tells a viewer who comes early to wait, and says closed when the run ends', () => {
    const w = new RunWatcher(true, 2);
    const got: WatchEvent[] = [];
    w.subscribe('r2', (e) => got.push(e));
    expect(got[0]).toMatchObject({ event: 'status', data: { state: 'waiting' } });
    w.end('r2', 'The run ended.');
    expect(got.at(-1)).toMatchObject({ event: 'closed' });
  });

  it('says other browsers cannot be shown', () => {
    const w = new RunWatcher(true, 2);
    const got: WatchEvent[] = [];
    w.subscribe('r3', (e) => got.push(e));
    w.attach('r3', fakePage().page, false);
    expect(got.at(-1)).toMatchObject({ data: { state: 'unsupported' } });
  });

  it('limits viewers and can be turned off', () => {
    const w = new RunWatcher(true, 1);
    w.subscribe('a', () => undefined);
    expect(() => w.subscribe('b', () => undefined)).toThrow(WatchError);
    expect(() => new RunWatcher(false, 5).subscribe('a', () => undefined)).toThrow(/turned off/);
  });
});
