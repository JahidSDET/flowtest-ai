import { beforeEach, describe, expect, it } from 'vitest';
import { accessibleName, buildTarget, roleOf } from '../src/locators.js';

beforeEach(() => {
  document.body.innerHTML = `
    <form>
      <label for="email">Email</label><input id="email" type="email" />
      <label>Password <input type="password" name="pw" /></label>
      <button type="submit" data-testid="login-submit">Sign in</button>
      <button type="button">Cancel</button>
      <button type="button">Cancel</button>
      <a href="/help">Need help?</a>
      <div id=":r1:"><span>Welcome back</span></div>
      <input id="field-12345" data-qa="coupon" />
      <select id="country"><option>Canada</option></select>
    </form>`;
});

describe('buildTarget', () => {
  it('prefers a test id, then role and name, and keeps only unique locators', () => {
    const t = buildTarget(document.querySelector('[data-testid]')!);
    expect(t.locators.map((l) => l.kind)).toEqual(['testId', 'role', 'text', 'css']);
    expect(t.locators[0]).toEqual({ kind: 'testId', value: 'login-submit' });
    expect(t.locators[1]).toEqual({ kind: 'role', value: 'button', name: 'Sign in' });
    expect(t.description).toBe('"Sign in" button');
  });

  it('uses the label for form fields', () => {
    const email = buildTarget(document.getElementById('email')!);
    expect(email.locators.map((l) => l.kind)).toEqual(['role', 'label', 'css']);
    expect(email.locators[1]).toEqual({ kind: 'label', value: 'Email' });
    expect(email.locators[2]).toEqual({ kind: 'css', value: '#email' });
    const pw = buildTarget(document.querySelector('input[type=password]')!);
    expect(pw.locators.some((l) => l.kind === 'label' && l.value === 'Password')).toBe(true);
  });

  it('drops a name that matches two elements and falls back to a CSS path', () => {
    const [first, second] = document.querySelectorAll('button[type=button]');
    const a = buildTarget(first!);
    const b = buildTarget(second!);
    expect(a.locators.map((l) => l.kind)).toEqual(['css']);
    expect(a.locators[0]!.value).not.toBe(b.locators[0]!.value);
    expect(document.querySelectorAll(a.locators[0]!.value)).toHaveLength(1);
  });

  it('does not trust generated ids and turns other test attributes into CSS', () => {
    const span = buildTarget(document.querySelector('span')!);
    expect(JSON.stringify(span.locators)).not.toContain(':r1:');
    expect(span.locators.map((l) => l.kind)).toEqual(['text', 'css']);
    const coupon = buildTarget(document.getElementById('field-12345')!);
    expect(coupon.locators.find((l) => l.kind === 'css')!.value).toBe('[data-qa="coupon"]');
  });
});

describe('roles and names', () => {
  it('reads the role and accessible name of common controls', () => {
    expect(roleOf(document.querySelector('a')!)).toBe('link');
    expect(roleOf(document.getElementById('country')!)).toBe('combobox');
    expect(accessibleName(document.querySelector('a')!)).toBe('Need help?');
    expect(accessibleName(document.getElementById('email')!)).toBe('Email');
  });
});

describe('matching like Playwright', () => {
  it('treats names as case-insensitive "contains", so a short name that also appears elsewhere is not unique', () => {
    document.body.innerHTML = `<button id="a">Save</button><button id="b">Save as draft</button>`;
    // getByRole('button', { name: 'Save' }) finds both buttons, so the plain locator is not safe.
    const t = buildTarget(document.getElementById('a')!);
    expect(t.locators[0]).toEqual({ kind: 'role', value: 'button', name: 'Save', exact: true });
    expect(t.locators[1]).toEqual({ kind: 'text', value: 'Save', exact: true });
    const longer = buildTarget(document.getElementById('b')!);
    expect(longer.locators[0]).toEqual({ kind: 'role', value: 'button', name: 'Save as draft' });
  });

  it('drops a locator that only differs by case from another element', () => {
    document.body.innerHTML = `<a href="/1" id="a">Pay</a><a href="/2" id="b">PAY</a>`;
    const t = buildTarget(document.getElementById('a')!);
    expect(t.locators[0]).toEqual({ kind: 'role', value: 'link', name: 'Pay', exact: true });
  });

  it('uses placeholder, alt text and title before CSS', () => {
    document.body.innerHTML = `
      <input id="q1" placeholder="Search products" />
      <img id="logo" alt="Company logo" src="x.png" />
      <span id="x" title="Close dialog"></span>`;
    expect(buildTarget(document.getElementById('q1')!).locators.map((l) => l.kind)).toEqual([
      'role',
      'placeholder',
      'css',
    ]);
    expect(buildTarget(document.getElementById('logo')!).locators.slice(0, 2)).toEqual([
      { kind: 'role', value: 'img', name: 'Company logo' },
      { kind: 'altText', value: 'Company logo' },
    ]);
    expect(buildTarget(document.getElementById('x')!).locators[0]).toEqual({
      kind: 'title',
      value: 'Close dialog',
    });
  });

  it('keeps the matching element, not a parent that contains the same text', () => {
    document.body.innerHTML = `<div id="p"><span id="c">Total</span></div>`;
    const t = buildTarget(document.getElementById('c')!);
    expect(t.locators[0]).toEqual({ kind: 'text', value: 'Total' });
  });

  it('reads the project test id attribute and makes data-testid a CSS locator then', () => {
    document.body.innerHTML = `<button id="b" data-cy="buy" data-testid="old">Buy</button>`;
    const t = buildTarget(document.getElementById('b')!, { testIdAttribute: 'data-cy' });
    expect(t.locators[0]).toEqual({ kind: 'testId', value: 'buy' });
    expect(t.locators.some((l) => l.kind === 'css' && l.value === '[data-testid="old"]')).toBe(
      true,
    );
    const def = buildTarget(document.getElementById('b')!);
    expect(def.locators[0]).toEqual({ kind: 'testId', value: 'old' });
  });
});
