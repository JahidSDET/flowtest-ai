import { describe, expect, it } from 'vitest';
import { contrastRatio, isSafeAccent, readableOn } from '../src/lib/color';

describe('brand color safety', () => {
  it('measures contrast like WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
  it('picks white text on dark colors and dark text on light ones', () => {
    expect(readableOn('#1d4ed8').text).toBe('#ffffff');
    expect(readableOn('#fde047').text).toBe('#0b1220');
  });
  it('accepts readable accents and refuses ones neither text color can sit on', () => {
    expect(isSafeAccent('#1d4ed8')).toBe(true);
    expect(isSafeAccent('#0f766e')).toBe(true);
    expect(isSafeAccent('#fde047')).toBe(true); // light, but dark text reads well
    expect(isSafeAccent('#7c7c7c')).toBe(false); // mid grey: 4.2:1 against white and 4.3:1 against dark
    expect(isSafeAccent('red')).toBe(false);
  });
});
