import { describe, expect, it } from 'vitest';
import { rejectMessage } from '../src/messages';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const popup = { id: ID, url: `chrome-extension://${ID}/popup.html` };
const tab = { id: ID, tab: { id: 7 }, url: 'https://app.example.com/' };
const start = {
  type: 'start',
  projectId: 'p1',
  tabId: 1,
  windowId: 1,
  url: 'https://app.example.com',
};

describe('extension message checks', () => {
  it('accepts the popup controls and steps from the recorded tab', () => {
    expect(rejectMessage(start, popup, ID)).toBeNull();
    expect(rejectMessage({ type: 'stop' }, popup, ID)).toBeNull();
    expect(rejectMessage({ type: 'pick', kind: 'text' }, popup, ID)).toBeNull();
    expect(rejectMessage({ type: 'step', step: { id: 'a', type: 'click' } }, tab, ID)).toBeNull();
    expect(rejectMessage({ type: 'hello' }, tab, ID)).toBeNull();
  });
  it('refuses another extension or an unknown sender', () => {
    expect(rejectMessage({ type: 'stop' }, { ...popup, id: 'other' }, ID)).not.toBeNull();
    expect(rejectMessage({ type: 'stop' }, {}, ID)).not.toBeNull();
  });
  it('refuses control messages that come from a tab', () => {
    for (const type of ['start', 'stop', 'discard', 'pause', 'dismiss'])
      expect(rejectMessage({ ...start, type }, tab, ID), type).not.toBeNull();
  });
  it('refuses steps that do not come from a tab, or are malformed or huge', () => {
    expect(
      rejectMessage({ type: 'step', step: { id: 'a', type: 'click' } }, popup, ID),
    ).not.toBeNull();
    expect(rejectMessage({ type: 'step', step: 'x' }, tab, ID)).not.toBeNull();
    expect(
      rejectMessage(
        { type: 'step', step: { id: 'a', type: 'fill', value: 'x'.repeat(60_000) } },
        tab,
        ID,
      ),
    ).not.toBeNull();
  });
  it('refuses bad payloads and unknown types', () => {
    expect(rejectMessage(null, popup, ID)).not.toBeNull();
    expect(rejectMessage({ type: 'eval' }, popup, ID)).not.toBeNull();
    expect(rejectMessage({ ...start, url: 'javascript:alert(1)' }, popup, ID)).not.toBeNull();
    expect(rejectMessage({ ...start, projectId: '' }, popup, ID)).not.toBeNull();
    expect(rejectMessage({ ...start, tabId: 'x' }, popup, ID)).not.toBeNull();
    expect(rejectMessage({ type: 'pick', kind: 'script' }, popup, ID)).not.toBeNull();
  });
});

describe('checkPage message', () => {
  const popup = { id: 'x', url: 'chrome-extension://x/popup.html' };
  it('accepts url and title checks from the popup only', () => {
    expect(rejectMessage({ type: 'checkPage', kind: 'url' }, popup, 'x')).toBeNull();
    expect(rejectMessage({ type: 'checkPage', kind: 'title' }, popup, 'x')).toBeNull();
    expect(rejectMessage({ type: 'checkPage', kind: 'html' }, popup, 'x')).toBe('bad check kind');
    expect(
      rejectMessage({ type: 'checkPage', kind: 'url' }, { id: 'x', tab: { id: 1 } }, 'x'),
    ).not.toBeNull();
  });
});
