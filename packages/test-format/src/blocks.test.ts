import { describe, expect, it } from 'vitest';
import { matchBlocks } from './blocks.js';

const types = (...t: string[]) => t.map((type) => ({ type }));

describe('matchBlocks', () => {
  it('matches nested blocks and reports depth', () => {
    const r = matchBlocks(types('if', 'click', 'repeat', 'click', 'end', 'else', 'click', 'end'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.end.get(0)).toBe(7);
    expect(r.info.end.get(2)).toBe(4);
    expect(r.info.otherwise.get(0)).toBe(5);
    expect(r.info.depth).toEqual([0, 1, 1, 2, 1, 0, 1, 0]);
  });

  it('explains unmatched blocks in plain language', () => {
    expect(matchBlocks(types('if', 'click'))).toMatchObject({ ok: false, index: 0 });
    expect(matchBlocks(types('end'))).toMatchObject({ ok: false, index: 0 });
    expect(matchBlocks(types('repeat', 'else', 'end'))).toMatchObject({ ok: false, index: 1 });
    expect(matchBlocks(types('if', 'else', 'else', 'end'))).toMatchObject({ ok: false, index: 2 });
  });

  it('limits nesting to three levels', () => {
    expect(matchBlocks(types('if', 'if', 'if', 'if', 'end', 'end', 'end', 'end'))).toMatchObject({
      ok: false,
      index: 3,
    });
  });
});
