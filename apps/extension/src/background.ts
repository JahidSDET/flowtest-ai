import { createApi } from './api.js';
import { Recorder, explain, type Store } from './recorder.js';
import { rejectMessage } from './messages.js';
import type { Msg, Session } from './types.js';

const KEY = 'session';

const store: Store = {
  async load() {
    return ((await chrome.storage.local.get(KEY))[KEY] as Session | undefined) ?? null;
  },
  async save(s) {
    if (s) await chrome.storage.local.set({ [KEY]: s });
    else await chrome.storage.local.remove(KEY);
  },
};

let lastShot = 0;
/** Chrome allows about two screenshots a second, so they are spaced out. */
async function screenshot(s: Session): Promise<string | null> {
  const wait = lastShot + 600 - Date.now();
  lastShot = Date.now() + Math.max(wait, 0);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  try {
    return await chrome.tabs.captureVisibleTab(s.windowId, { format: 'jpeg', quality: 60 });
  } catch {
    return null; // for example the tab is in the background; the step is still recorded
  }
}

/** The API client follows the saved server address, which can change between recordings. */
async function recorder(): Promise<Recorder> {
  const { settings } = (await chrome.storage.local.get('settings')) as {
    settings?: { serverUrl: string };
  };
  const session = await store.load();
  const serverUrl = session?.serverUrl ?? settings?.serverUrl ?? '';
  return new Recorder({ api: createApi(serverUrl), store, screenshot });
}

/** The count on the toolbar icon shows that recording is on, without putting anything on the page or in screenshots. */
async function tellTab(s: Session | null) {
  await chrome.action.setBadgeText({ text: s && !s.result ? String(s.steps.length) : '' });
  await chrome.action.setBadgeBackgroundColor({
    color: s?.status === 'paused' ? '#d97706' : '#dc2626',
  });
}

async function inject(tabId: number) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
    injectImmediately: true,
  });
}

async function handle(msg: Msg, sender: chrome.runtime.MessageSender) {
  const rec = await recorder();
  const s = await store.load();
  switch (msg.type) {
    case 'start': {
      if (s) return { error: 'A recording is already running. Stop it first.' };
      const { settings } = (await chrome.storage.local.get('settings')) as {
        settings?: { serverUrl: string };
      };
      try {
        const api = createApi(settings?.serverUrl ?? '');
        const r = new Recorder({ api, store, screenshot });
        await r.start({
          ...msg,
          serverUrl: settings?.serverUrl ?? '',
          ...(msg.name ? { name: msg.name } : {}),
        });
        await inject(msg.tabId);
        await tellTab(await store.load());
      } catch (e) {
        await store.save(null);
        return { error: explain(e) };
      }
      return { ok: true };
    }
    case 'step': {
      if (!s || sender.tab?.id !== s.tabId) return undefined;
      await rec.addStep(msg.step);
      await tellTab(await store.load());
      return undefined;
    }
    case 'hello':
      return undefined;
    case 'pause':
    case 'resume':
      await rec.setPaused(msg.type === 'pause');
      await tellTab(await store.load());
      return { ok: true };
    case 'undo':
      await rec.undo();
      await tellTab(await store.load());
      return { ok: true };
    case 'retry':
      await rec.flush();
      return { ok: true };
    case 'pick':
      if (s) await chrome.tabs.sendMessage(s.tabId, msg).catch(() => undefined);
      return { ok: true };
    case 'checkPage': {
      if (!s) return { error: 'No recording is running.' };
      const tab = await chrome.tabs.get(s.tabId).catch(() => undefined);
      if (!tab?.url) return { error: 'Open the recorded tab first.' };
      if (msg.kind === 'url') {
        const u = new URL(tab.url);
        await rec.addStep({
          type: 'assertUrl',
          url: u.origin + u.pathname,
          match: 'contains',
        } as never);
      } else {
        if (!tab.title) return { error: 'This page has no title to check.' };
        await rec.addStep({ type: 'assertTitle', text: tab.title, match: 'equals' } as never);
      }
      await tellTab(await store.load());
      return { ok: true };
    }
    case 'stop': {
      const ok = await rec.stop(msg.name);
      await tellTab(await store.load());
      if (ok && s) await chrome.tabs.sendMessage(s.tabId, { type: 'end' }).catch(() => undefined);
      return { ok };
    }
    case 'discard': {
      const ok = await rec.discard();
      await tellTab(await store.load());
      if (ok && s) await chrome.tabs.sendMessage(s.tabId, { type: 'end' }).catch(() => undefined);
      return { ok };
    }
    case 'dismiss':
      await rec.dismiss();
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((msg: Msg, sender, sendResponse) => {
  const why = rejectMessage(msg, sender, chrome.runtime.id);
  if (why) {
    sendResponse({ error: 'That message was refused.' });
    return false;
  }
  handle(msg, sender).then(sendResponse, (e: unknown) => sendResponse({ error: explain(e) }));
  return true; // the answer is sent later
});

// Typing an address, using a bookmark or reloading is a step of its own; links and form submits are not.
const TYPED = new Set([
  'typed',
  'auto_bookmark',
  'generated',
  'start_page',
  'keyword',
  'keyword_generated',
]);
chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return;
  const s = await store.load();
  if (!s || s.tabId !== d.tabId || s.status === 'stopping') return;
  await inject(d.tabId).catch(() => undefined);
  if (TYPED.has(d.transitionType)) {
    const rec = await recorder();
    await rec.addStep({ type: 'navigate', url: d.url });
    await tellTab(await store.load());
  }
});

void store.load().then(tellTab); // after Chrome restarts the worker

// Retry unsent steps now and then, so a network drop heals without any action from the person.
chrome.alarms.create('flush', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'flush') return;
  const s = await store.load();
  if (s && (s.pending.length > 0 || Object.keys(s.shots).length > 0) && s.status !== 'stopping') {
    await (await recorder()).flush();
  }
});

// If the recorded tab is closed, the recording stays; the popup offers to save or discard it.
