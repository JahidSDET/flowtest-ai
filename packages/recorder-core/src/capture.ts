import { accessibleName, buildTarget, roleOf, type Target } from './locators.js';

/** A step as the recorder sees it, before the background script gives it an id. */
export type DraftStep =
  | { type: 'click'; target: Target }
  | { type: 'fill'; target: Target; value: string }
  | { type: 'select'; target: Target; option: string }
  | { type: 'check'; target: Target; checked: boolean }
  | { type: 'pressKey'; key: string; target: Target }
  | { type: 'assertVisible'; target: Target }
  | { type: 'assertText'; target: Target; text: string; match: 'contains' }
  | { type: 'assertValue'; target: Target; value: string };

export type CheckKind = 'visible' | 'text';

export type CaptureOptions = {
  emit: (step: DraftStep) => void;
  /** Real clicks and typing are trusted events; tests pass false to use synthetic ones. */
  trustedOnly?: boolean;
  /** Ignore events inside our own on-page controls. */
  isOwnElement?: (el: Element) => boolean;
};

const INTERACTIVE =
  'a[href],button,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=switch],label,input[type=submit],input[type=button],input[type=image]';
const TEXT_INPUT =
  /^(text|email|search|tel|url|number|password|date|time|datetime-local|month|week)?$/i;
/** Fields whose content must never leave the page. The step keeps a {{variable}} placeholder instead. */
const SENSITIVE = (el: HTMLInputElement) =>
  el.type === 'password' || /^cc-/.test(el.autocomplete) || /one-time-code/.test(el.autocomplete);

export const isTextField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof el.ownerDocument.defaultView!.HTMLTextAreaElement ||
  (el instanceof el.ownerDocument.defaultView!.HTMLInputElement &&
    TEXT_INPUT.test(el.getAttribute('type') ?? ''));

/** The value to store for a typed field. Passwords and card fields become variables, never real values. */
export function recordedValue(el: HTMLInputElement | HTMLTextAreaElement): string {
  if (el instanceof el.ownerDocument.defaultView!.HTMLInputElement && SENSITIVE(el)) {
    return el.type === 'password' ? '{{password}}' : '{{secret}}';
  }
  return el.value;
}

/** Starts listening on a document. Returns functions to pick an element for a check and to stop. */
export function startCapture(doc: Document, opts: CaptureOptions) {
  const win = doc.defaultView!;
  const trusted = (e: Event) => opts.trustedOnly === false || e.isTrusted;
  const own = (e: Event) => {
    const t = e.target;
    return t instanceof win.Element && Boolean(opts.isOwnElement?.(t));
  };
  const lastFilled = new WeakMap<Element, string>();
  let picking: { kind: CheckKind; cleanup: () => void } | null = null;

  const fillOf = (el: HTMLInputElement | HTMLTextAreaElement) => {
    const value = recordedValue(el);
    if (lastFilled.get(el) === value) return;
    lastFilled.set(el, value);
    opts.emit({ type: 'fill', target: buildTarget(el), value });
  };

  const onClick = (e: Event) => {
    if (!trusted(e) || own(e) || picking || !(e.target instanceof win.Element)) return;
    const el = e.target;
    if (
      isTextField(el) ||
      el instanceof win.HTMLSelectElement ||
      el instanceof win.HTMLOptionElement
    )
      return;
    if (el instanceof win.HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      opts.emit({ type: 'check', target: buildTarget(el), checked: el.checked });
      return;
    }
    // A click on a label toggles its checkbox, which fires its own click; record only that one.
    const label = el.closest('label');
    if (
      label &&
      label.control instanceof win.HTMLInputElement &&
      /checkbox|radio/.test(label.control.type)
    )
      return;
    const target = el.closest(INTERACTIVE) ?? el;
    opts.emit({ type: 'click', target: buildTarget(target) });
  };
  const onChange = (e: Event) => {
    if (!trusted(e) || own(e) || picking || !(e.target instanceof win.Element)) return;
    const el = e.target;
    if (isTextField(el)) fillOf(el);
    else if (el instanceof win.HTMLSelectElement) {
      const option = el.selectedOptions[0];
      const label = (option?.label || option?.textContent || el.value).trim();
      opts.emit({ type: 'select', target: buildTarget(el), option: label });
    }
  };
  const onKeyDown = (e: Event) => {
    const k = e as KeyboardEvent;
    if (!trusted(e) || own(e) || picking || k.key !== 'Enter' || !(e.target instanceof win.Element))
      return;
    const el = e.target;
    if (!isTextField(el)) return;
    fillOf(el); // the typed value must come before the key press
    opts.emit({ type: 'pressKey', key: 'Enter', target: buildTarget(el) });
  };

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('change', onChange, true);
  doc.addEventListener('keydown', onKeyDown, true);

  /** Lets the user hover and click an element to add a check. Escape cancels. */
  function pickElement(kind: CheckKind, mark: (el: Element | null) => void, done?: () => void) {
    picking?.cleanup();
    const over = (e: Event) => mark(e.target instanceof win.Element && !own(e) ? e.target : null);
    const stop = (e: Event) => {
      if (own(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const click = (e: Event) => {
      if (own(e) || !(e.target instanceof win.Element)) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.target;
      const target = buildTarget(el);
      if (kind === 'text') {
        if (isTextField(el)) opts.emit({ type: 'assertValue', target, value: recordedValue(el) });
        else {
          const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
          opts.emit(
            text
              ? { type: 'assertText', target, text, match: 'contains' }
              : { type: 'assertVisible', target },
          );
        }
      } else opts.emit({ type: 'assertVisible', target });
      cleanup();
    };
    const key = (e: Event) => {
      if ((e as KeyboardEvent).key === 'Escape') cleanup();
    };
    function cleanup() {
      doc.removeEventListener('mouseover', over, true);
      for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup'] as const) {
        doc.removeEventListener(t, stop, true);
      }
      doc.removeEventListener('click', click, true);
      doc.removeEventListener('keydown', key, true);
      mark(null);
      picking = null;
      done?.();
    }
    doc.addEventListener('mouseover', over, true);
    for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup'] as const) {
      doc.addEventListener(t, stop, true);
    }
    doc.addEventListener('click', click, true);
    doc.addEventListener('keydown', key, true);
    picking = { kind, cleanup };
  }

  return {
    pickElement,
    cancelPick: () => picking?.cleanup(),
    stop() {
      picking?.cleanup();
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('change', onChange, true);
      doc.removeEventListener('keydown', onKeyDown, true);
    },
  };
}

export { accessibleName, roleOf };
