import { describe, expect, it } from 'vitest';
import { safeNext } from '@/lib/safe-next';

describe('safeNext', () => {
  it('keeps paths on this site and refuses everything else', () => {
    expect(safeNext('/oauth/consent?request=abc')).toBe('/oauth/consent?request=abc');
    expect(safeNext(null)).toBe('/');
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:x'])
      expect(safeNext(bad), bad).toBe('/');
  });
});
