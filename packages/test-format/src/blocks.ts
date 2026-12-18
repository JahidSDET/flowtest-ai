/** The block steps: If and Repeat open a block, Else splits an If, End closes either. The list stays flat. */
type Marker = { type: string };

export interface BlockInfo {
  /** For an `if` or `repeat`: the index of its closing `end`. */
  end: Map<number, number>;
  /** For an `if`: the index of its `else`, when it has one. */
  otherwise: Map<number, number>;
  /** For an `else` or `end`: the index of the `if` or `repeat` it belongs to. */
  opener: Map<number, number>;
  /** How many blocks are open around each step (an opener counts as outside its own block). */
  depth: number[];
}

export const MAX_BLOCK_DEPTH = 3;

/** Matches openers with their `else` and `end`, or says what is wrong in plain language. */
export function matchBlocks(
  steps: readonly Marker[],
): { ok: true; info: BlockInfo } | { ok: false; index: number; message: string } {
  const info: BlockInfo = {
    end: new Map(),
    otherwise: new Map(),
    opener: new Map(),
    depth: [],
  };
  const open: number[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.type === 'else' || s.type === 'end') info.depth.push(Math.max(0, open.length - 1));
    else info.depth.push(open.length);
    if (s.type === 'if' || s.type === 'repeat') {
      if (open.length >= MAX_BLOCK_DEPTH)
        return {
          ok: false,
          index: i,
          message: `Blocks can be nested ${MAX_BLOCK_DEPTH} levels deep. Move this step out of the other blocks.`,
        };
      open.push(i);
    } else if (s.type === 'else') {
      const o = open[open.length - 1];
      if (o === undefined || steps[o]!.type !== 'if' || info.otherwise.has(o))
        return {
          ok: false,
          index: i,
          message:
            'An "Otherwise" step must follow an "If" step that has none yet. Move or remove it.',
        };
      info.otherwise.set(o, i);
      info.opener.set(i, o);
    } else if (s.type === 'end') {
      const o = open.pop();
      if (o === undefined)
        return {
          ok: false,
          index: i,
          message:
            'This "End" step closes nothing. Remove it, or add an "If" or "Repeat" step above.',
        };
      info.end.set(o, i);
      info.opener.set(i, o);
    }
  }
  const left = open[open.length - 1];
  if (left !== undefined)
    return {
      ok: false,
      index: left,
      message: 'This block is never closed. Add an "End" step after the steps that belong in it.',
    };
  return { ok: true, info };
}

export function findBlockError(
  steps: readonly Marker[],
): { index: number; message: string } | undefined {
  const r = matchBlocks(steps);
  return r.ok ? undefined : { index: r.index, message: r.message };
}
