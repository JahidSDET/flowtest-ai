import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startCapture, type DraftStep } from '../src/capture.js';

let steps: DraftStep[];
let cap: ReturnType<typeof startCapture>;

beforeEach(() => {
  steps = [];
  document.body.innerHTML = `
    <form onsubmit="return false">
      <label for="email">Email</label><input id="email" type="email" />
      <label for="pw">Password</label><input id="pw" type="password" />
      <label><input type="checkbox" id="remember" /> Remember me</label>
      <select id="plan" aria-label="Plan"><option>Free</option><option>Pro</option></select>
      <button type="submit"><span id="inner">Sign in</span></button>
      <p id="msg">Welcome back, Dana</p>
      <div id="ft-overlay">our own control</div>
    </form>`;
  cap = startCapture(document, {
    emit: (s) => steps.push(s),
    trustedOnly: false,
    isOwnElement: (el) => el.closest('#ft-overlay') !== null,
  });
});

afterEach(() => cap.stop());

const type = (id: string, value: string) => {
  const el = document.getElementById(id) as HTMLInputElement;
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
};
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('capture', () => {
  it('records a login flow: fills, password placeholder, checkbox and a click on the button, not its inner span', () => {
    click(document.getElementById('email')!); // focusing a field is not a step
    type('email', 'dana@shop.test');
    type('pw', 'hunter2-real-password');
    const box = document.getElementById('remember') as HTMLInputElement;
    click(box); // a real click flips the box
    click(document.getElementById('inner')!);
    expect(steps.map((s) => s.type)).toEqual(['fill', 'fill', 'check', 'click']);
    expect(steps[0]).toMatchObject({ value: 'dana@shop.test' });
    expect(steps[1]).toMatchObject({ value: '{{password}}' });
    expect(JSON.stringify(steps)).not.toContain('hunter2');
    expect(steps[2]).toMatchObject({ checked: true });
    expect(steps[3]).toMatchObject({
      target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }, expect.anything()] },
    });
  });

  it('records the option label for selects, and a submit by pressing Enter after the typed value', () => {
    const plan = document.getElementById('plan') as HTMLSelectElement;
    plan.value = 'Pro';
    plan.dispatchEvent(new Event('change', { bubbles: true }));
    const email = document.getElementById('email') as HTMLInputElement;
    email.value = 'a@b.test';
    email.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(steps.map((s) => s.type)).toEqual(['select', 'fill', 'pressKey']);
    expect(steps[0]).toMatchObject({ option: 'Pro' });
    // The change event that follows the Enter press must not repeat the same fill.
    email.dispatchEvent(new Event('change', { bubbles: true }));
    expect(steps).toHaveLength(3);
  });

  it('adds checks by picking an element, and ignores its own controls', () => {
    const marked: (Element | null)[] = [];
    cap.pickElement('text', (el) => marked.push(el));
    click(document.getElementById('ft-overlay')!);
    expect(steps).toHaveLength(0);
    click(document.getElementById('msg')!);
    expect(steps).toEqual([
      expect.objectContaining({
        type: 'assertText',
        text: 'Welcome back, Dana',
        match: 'contains',
      }),
    ]);
    // Picking ends after one element, so later clicks are recorded as normal steps again.
    click(document.getElementById('inner')!);
    expect(steps.at(-1)!.type).toBe('click');
  });

  it('stops listening', () => {
    cap.stop();
    click(document.getElementById('inner')!);
    expect(steps).toHaveLength(0);
  });
});
