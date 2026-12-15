import { startCapture, type CheckKind, type DraftStep } from '@flowtest/recorder-core';
import { S } from './strings.js';
import type { Msg } from './types.js';

// Injected only into the tab being recorded. Safe to inject twice (after a page change it starts fresh).
type Win = Window & { __flowtestRecorder?: { stop(): void } };
const w = window as Win;
w.__flowtestRecorder?.stop();

const host = document.createElement('div');
host.id = 'flowtest-recorder-root';
const shadow = host.attachShadow({ mode: 'closed' });
shadow.innerHTML = `
  <style>
    .hint{position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483647;
      font:500 13px/1.3 system-ui,sans-serif;background:#2563eb;color:#fff;padding:8px 12px;border-radius:8px;pointer-events:none}
    .box{position:fixed;z-index:2147483646;border:2px solid #2563eb;background:#2563eb22;pointer-events:none;display:none}
  </style>
  <div class="hint" hidden></div><div class="box"></div>`;
const hint = shadow.querySelector<HTMLElement>('.hint')!;
const box = shadow.querySelector<HTMLElement>('.box')!;

const capture = startCapture(document, {
  emit: (step: DraftStep) => {
    void chrome.runtime.sendMessage({ type: 'step', step } satisfies Msg);
  },
  isOwnElement: (el) => el === host,
});

function highlight(el: Element | null) {
  if (!el) {
    box.style.display = 'none';
    return;
  }
  const r = el.getBoundingClientRect();
  Object.assign(box.style, {
    display: 'block',
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  });
}

chrome.runtime.onMessage.addListener((msg: { type: string; kind?: CheckKind }) => {
  if (msg.type === 'pick' && msg.kind) {
    hint.textContent = S.pickHint;
    hint.hidden = false;
    capture.pickElement(msg.kind, highlight, () => (hint.hidden = true));
  } else if (msg.type === 'end') {
    w.__flowtestRecorder?.stop();
  }
});

w.__flowtestRecorder = {
  stop() {
    capture.stop();
    host.remove();
    delete w.__flowtestRecorder;
  },
};
document.documentElement.append(host);
void chrome.runtime.sendMessage({ type: 'hello' } satisfies Msg);
