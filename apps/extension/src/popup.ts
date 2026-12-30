import { createApi } from './api.js';
import { S } from './strings.js';
import type { Msg, Session, Settings } from './types.js';

const app = document.getElementById('app')!;
type Child = Node | string | null | false | undefined;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'onclick' || k === 'oninput' || k === 'onchange') {
      (el as unknown as Record<string, unknown>)[k] = v;
    } else if (v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids) if (kid) el.append(kid);
  return el;
}

const send = (m: Msg) =>
  chrome.runtime.sendMessage(m) as Promise<{ ok?: boolean; error?: string } | undefined>;
const getSettings = async (): Promise<Settings> =>
  ((await chrome.storage.local.get('settings')).settings as Settings | undefined) ?? {
    serverUrl: '',
  };
const setSettings = (s: Settings) => chrome.storage.local.set({ settings: s });
const getSession = async () =>
  ((await chrome.storage.local.get('session')).session as Session | undefined) ?? null;

type Setup = { name?: string; projects: { id: string; name: string }[]; error?: string };
let setup: Setup | null = null;
let notice = '';

/** The address must be a full http(s) URL. Returns it without a trailing slash, or null. */
function cleanAddress(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

async function connect(address: string) {
  const serverUrl = cleanAddress(address);
  if (!serverUrl) return { error: S.badAddress } as Setup & { error: string };
  const settings = await getSettings();
  await setSettings({ ...settings, serverUrl });
  try {
    const api = createApi(serverUrl);
    const me = await api.me();
    if (!me) return { projects: [], error: S.notSignedIn };
    const projects = await api.projects();
    return { name: me.name, projects, ...(projects.length ? {} : { error: S.noProjects }) };
  } catch {
    return { projects: [], error: S.unreachable };
  }
}

function connectView(settings: Settings) {
  const input = h('input', {
    type: 'url',
    value: settings.serverUrl,
    placeholder: 'https://flowtest.example.com',
    'aria-describedby': 'hint',
  });
  const go = async () => {
    setup = await connect(input.value);
    void render();
  };
  input.onchange = () => void go();
  return [
    h('label', {}, S.serverLabel, input, h('small', { id: 'hint' }, S.serverHint)),
    h('button', { class: 'primary', onclick: () => void go() }, S.connect),
    setup?.error && h('p', { class: 'error', role: 'alert' }, setup.error),
    setup?.error === S.notSignedIn &&
      h('a', { href: settings.serverUrl, target: '_blank', rel: 'noreferrer' }, S.openFlowTest),
  ];
}

function readyView(settings: Settings) {
  const projects = setup?.projects ?? [];
  const select = h(
    'select',
    {
      onchange: () => void setSettings({ ...settings, projectId: select.value }),
    },
    ...projects.map((p) =>
      h(
        'option',
        { value: p.id, ...(p.id === settings.projectId ? { selected: true } : {}) },
        p.name,
      ),
    ),
  );
  const name = h('input', { type: 'text', maxlength: '120', placeholder: 'Login works' });
  const shots = h('input', {
    type: 'checkbox',
    onchange: () => void setSettings({ ...settings, captureScreenshots: shots.checked }),
    ...(settings.captureScreenshots === false ? {} : { checked: true }),
  });
  const start = async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url) {
      notice = S.noTab;
      return void render();
    }
    if (!/^https?:/.test(tab.url)) {
      notice = S.badTab;
      return void render();
    }
    await setSettings({ ...settings, projectId: select.value });
    const res = await send({
      type: 'start',
      projectId: select.value,
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      captureScreenshots: shots.checked,
      ...(name.value.trim() ? { name: name.value.trim() } : {}),
    });
    notice = res?.error ?? '';
    void render();
  };
  return [
    h('p', { class: 'ok' }, S.connected(setup?.name ?? '')),
    h('label', {}, S.project, select),
    h('label', {}, S.testName, name),
    h('label', { class: 'check' }, shots, ' ' + S.captureShots),
    h('p', { class: 'hint' }, S.captureShotsHint),
    h('button', { class: 'primary', onclick: () => void start() }, S.start),
    notice && h('p', { class: 'error', role: 'alert' }, notice),
    h('button', { onclick: () => ((setup = null), void render()) }, S.serverLabel + '…'),
  ];
}

function recordingView(s: Session) {
  const paused = s.status === 'paused';
  const busy = s.status === 'stopping';
  const name = h('input', {
    type: 'text',
    maxlength: '120',
    placeholder: s.name ?? '',
    value: s.name ?? '',
  });
  const waiting = s.pending.length + Object.keys(s.shots).length;
  const act =
    (m: Msg, close = false) =>
    async () => {
      const res = await send(m);
      if (res?.error) notice = res.error;
      if (close) window.close();
      else void render();
    };
  return [
    h(
      'h1',
      {},
      h('span', { class: paused ? 'dot paused' : 'dot', 'aria-hidden': true }),
      busy ? S.stopping : paused ? S.paused : S.recording,
    ),
    s.steps.length ? h('p', { class: 'count' }, S.stepCount(s.steps.length)) : null,
    s.steps.length
      ? h('ol', { id: 'steps' }, ...s.steps.map((x) => h('li', {}, x.text)))
      : h('p', { class: 'hint' }, S.noSteps),
    !s.captureScreenshots &&
      h('p', { class: 'hint' }, s.projectBlocksScreenshots ? S.shotsOffByProject : S.shotsOff),
    h('p', { class: 'hint' }, waiting ? S.waitingToSend(s.pending.length) : S.allSent),
    (s.error || notice) && h('p', { class: 'error', role: 'alert' }, s.error ?? notice),
    s.error && h('button', { onclick: act({ type: 'retry' }) }, S.retry),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        { onclick: act({ type: paused ? 'resume' : 'pause' }), disabled: busy },
        paused ? S.resume : S.pause,
      ),
      h('button', { onclick: act({ type: 'undo' }), disabled: busy || !s.steps.length }, S.undo),
    ),
    h('p', { class: 'count' }, S.addCheck),
    h(
      'div',
      { class: 'row' },
      h(
        'button',
        { onclick: act({ type: 'pick', kind: 'visible' }, true), disabled: busy },
        S.checkVisible,
      ),
      h(
        'button',
        { onclick: act({ type: 'pick', kind: 'text' }, true), disabled: busy },
        S.checkText,
      ),
    ),
    h(
      'div',
      { class: 'row' },
      h('button', { onclick: act({ type: 'checkPage', kind: 'url' }), disabled: busy }, S.checkUrl),
      h(
        'button',
        { onclick: act({ type: 'checkPage', kind: 'title' }), disabled: busy },
        S.checkTitle,
      ),
    ),
    h('label', {}, S.testName, name),
    h(
      'button',
      {
        class: 'primary',
        disabled: busy,
        onclick: () =>
          void act({ type: 'stop', ...(name.value.trim() ? { name: name.value.trim() } : {}) })(),
      },
      S.stop,
    ),
    h('button', { class: 'danger', disabled: busy, onclick: act({ type: 'discard' }) }, S.discard),
  ];
}

function resultView(s: Session) {
  const r = s.result!;
  const url = `${s.serverUrl}/projects/${s.projectId}/tests/${r.testId}`;
  return [
    h('p', { class: 'ok' }, S.saved(r.stepCount)),
    r.missingVariables.length > 0 && h('p', {}, S.missingVariables(r.missingVariables)),
    h('a', { href: url, target: '_blank', rel: 'noreferrer' }, S.openTest),
    h(
      'button',
      {
        onclick: async () => {
          await send({ type: 'dismiss' });
          notice = '';
          setup = null;
          void render();
        },
      },
      'Done',
    ),
  ];
}

async function render() {
  const [settings, session] = await Promise.all([getSettings(), getSession()]);
  let body: Child[];
  if (session?.result) body = resultView(session);
  else if (session) body = recordingView(session);
  else if (setup && !setup.error) body = readyView(settings);
  else body = connectView(settings);
  const title =
    !session || session.result
      ? h(
          'header',
          { class: 'brand' },
          h('img', { src: 'icons/icon-48.png', alt: '' }),
          h('h1', {}, S.appName),
        )
      : null;
  app.replaceChildren(...([title, ...body].filter(Boolean) as Node[]));
  const list = document.getElementById('steps');
  if (list) list.scrollTop = list.scrollHeight; // newest step stays in view
}

chrome.storage.onChanged.addListener((_c, area) => {
  if (area === 'local' && !app.querySelector('input:focus')) void render();
});

void (async () => {
  const settings = await getSettings();
  if (settings.serverUrl && !(await getSession())) setup = await connect(settings.serverUrl);
  await render();
})();
