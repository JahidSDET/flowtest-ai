import { startCapture, type CheckKind } from './capture.js';

/**
 * Injected into every page of the in-app recorder (top frame only). Steps go to the worker through
 * the `__flowtestStep` binding that Playwright adds. The recorder page can ask for an element check
 * by calling `__flowtestPick('visible' | 'text')`.
 */
type Win = Window &
  typeof globalThis & {
    __flowtestStep?: (json: string) => void;
    __flowtestPick?: (kind: CheckKind) => void;
    __flowtestCancelPick?: () => void;
    __flowtestInjected?: boolean;
  };
const w = window as Win;

if (w.top === w && !w.__flowtestInjected) {
  w.__flowtestInjected = true;
  const box = document.createElement('div');
  Object.assign(box.style, {
    position: 'fixed',
    zIndex: '2147483646',
    border: '2px solid #2563eb',
    background: '#2563eb22',
    pointerEvents: 'none',
    display: 'none',
  });
  const mount = () => document.documentElement.append(box);
  if (document.documentElement) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });

  const highlight = (el: Element | null) => {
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
  };
  const capture = startCapture(document, {
    emit: (step) => w.__flowtestStep?.(JSON.stringify(step)),
    isOwnElement: (el) => el === box,
  });
  w.__flowtestPick = (kind) => capture.pickElement(kind, highlight);
  w.__flowtestCancelPick = () => capture.cancelPick();
}
