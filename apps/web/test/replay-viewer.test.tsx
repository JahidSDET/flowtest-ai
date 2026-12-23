import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Replay } from '@flowtest/contracts';
import { firstFrame, frameWindow, ReplayViewer } from '../src/components/replay-viewer';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const frame = (over: Partial<Replay['frames'][number]>): Replay['frames'][number] => ({
  position: 0,
  depth: 0,
  description: 'Go to /login',
  status: 'PASSED',
  startMs: 0,
  endMs: 100,
  ...over,
});
const replay: Replay = {
  version: 1,
  width: 1280,
  height: 720,
  frames: [
    frame({ after: 0 }),
    frame({
      position: 1,
      description: 'Click "Save"',
      startMs: 200,
      endMs: 300,
      before: 0,
      after: 1,
      box: { on: 'before', x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
    }),
    frame({ position: 2, description: 'Sign in', status: 'FAILED', startMs: 400, before: 1 }),
    frame({
      position: 2,
      depth: 1,
      description: '<img src=x onerror=alert(1)>',
      status: 'FAILED',
      startMs: 500,
      before: 1,
      after: 2,
      error: 'The check failed.',
    }),
  ],
  pictures: [null, 'QUFB', 'QkJC'],
  requests: [
    { at: 250, method: 'POST', url: 'https://shop.test/save', type: 'fetch', status: 500 },
    { at: 10, method: 'GET', url: 'https://shop.test/login', type: 'document', status: 200 },
  ],
};
const logs = [{ at: 260, kind: 'error', text: 'Could not save' }];
const steps = () => within(screen.getAllByRole('list')[0]!).getAllByRole('button');

describe('ReplayViewer', () => {
  it('opens on the step that failed, the inner one of a step group, and says why', () => {
    render(<ReplayViewer replay={replay} logs={logs} skipped={2} />);
    expect(steps()[3]!.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('The check failed.')).toBeTruthy();
    expect(screen.getByText('2 later steps did not run.')).toBeTruthy();
    expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/jpeg;base64,QkJC');
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('shows the element, the requests and the browser messages of the chosen step only', () => {
    render(<ReplayViewer replay={replay} logs={logs} skipped={0} />);
    expect(screen.queryByText(/Could not save/)).toBeNull();
    fireEvent.click(steps()[1]!);
    // Its picture before the step was dropped, so there is nothing to draw the box on.
    expect(screen.getByText(/left out to save space/)).toBeTruthy();
    expect(screen.queryByTestId('replay-target')).toBeNull();
    expect(screen.getByText('https://shop.test/save')).toBeTruthy();
    expect(screen.queryByText('https://shop.test/login')).toBeNull();
    expect(screen.getByText(/Could not save/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'After' }));
    expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/jpeg;base64,QUFB');
  });

  it('marks the element on the picture it was measured on', () => {
    render(
      <ReplayViewer
        replay={{ ...replay, pictures: ['QUFB', 'QUFB', 'QkJC'] }}
        logs={[]}
        skipped={0}
      />,
    );
    fireEvent.click(steps()[1]!);
    expect(screen.getByTestId('replay-target').style.left).toBe('10%');
    fireEvent.click(screen.getByRole('button', { name: 'After' }));
    expect(screen.queryByTestId('replay-target')).toBeNull();
  });

  it('moves with the arrow keys and plays from the start to the end', () => {
    vi.useFakeTimers();
    render(<ReplayViewer replay={replay} logs={[]} skipped={0} />);
    fireEvent.keyDown(steps()[3]!, { key: 'ArrowLeft' });
    expect(steps()[2]!.getAttribute('aria-current')).toBe('step');
    fireEvent.keyDown(steps()[2]!, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(steps()[0]!.getAttribute('aria-current')).toBe('step');
    for (let i = 0; i < 10; i++) act(() => void vi.advanceTimersByTime(1200));
    expect(steps()[3]!.getAttribute('aria-current')).toBe('step');
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  });

  it('copes with a run that stopped before its first step', () => {
    render(<ReplayViewer replay={{ ...replay, frames: [] }} logs={[]} skipped={3} />);
    expect(screen.getByText(/nothing to replay/)).toBeTruthy();
  });
});

describe('replay helpers', () => {
  it('opens the last step when nothing failed', () => {
    expect(firstFrame([frame({}), frame({ position: 1 })])).toBe(1);
  });
  it('gives a step group everything its inner steps did', () => {
    expect(frameWindow(replay.frames, 1)).toEqual({ from: 200, to: 400 });
    expect(frameWindow(replay.frames, 2)).toEqual({ from: 400, to: Infinity });
  });
});
