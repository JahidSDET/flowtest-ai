import { PHONES, VIEWPORT_SIZES, type Viewport } from '@flowtest/contracts';
import { phoneOptions } from '@flowtest/playwright-adapter';
import { describe, expect, it } from 'vitest';

describe('phones', () => {
  // The recorder draws its picture at the size in the contracts, and the browser uses Playwright's.
  it.each(Object.entries(PHONES))('%s has the size Playwright gives it', (id, phone) => {
    const options = phoneOptions(phone.name);
    expect(VIEWPORT_SIZES[id as Viewport]).toEqual(options.viewport);
    expect(options).toMatchObject({ isMobile: true, hasTouch: true });
  });
});
