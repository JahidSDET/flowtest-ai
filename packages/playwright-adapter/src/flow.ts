import { matchBlocks, type Step } from '@flowtest/test-format';

/** A test may run at most this many steps in all (loops included), so nothing runs for ever. */
export const MAX_EXECUTED_STEPS = 5000;

export interface FlowRunner {
  /**
   * Runs step `i`. For `if`, returns true to run its block. For `repeat`, `round` is how many rounds
   * have run so far and the result is true to run one more. Returns 'stop' to end the walk.
   */
  run(i: number, round: number): Promise<boolean | 'stop' | undefined>;
}

/**
 * Walks a flat step list, honouring If / Otherwise / Repeat / End blocks. Every step that runs goes
 * through `runner.run`; steps in a block that is skipped are never passed to it.
 */
export async function walkSteps(steps: readonly Step[], runner: FlowRunner): Promise<void> {
  const blocks = matchBlocks(steps);
  if (!blocks.ok) throw new Error(blocks.message);
  const { end, otherwise, opener } = blocks.info;
  const rounds = new Map<number, number>();
  let pc = 0;
  let executed = 0;
  while (pc < steps.length) {
    if (++executed > MAX_EXECUTED_STEPS)
      throw new Error(
        `The test ran more than ${String(MAX_EXECUTED_STEPS)} steps. Lower the number of rounds in a Repeat step.`,
      );
    const step = steps[pc]!;
    const result = await runner.run(pc, step.type === 'repeat' ? (rounds.get(pc) ?? 0) : 0);
    if (result === 'stop') return;
    switch (step.type) {
      case 'if': {
        if (result) pc++;
        else {
          const other = otherwise.get(pc);
          pc = other !== undefined ? other + 1 : end.get(pc)!;
        }
        break;
      }
      case 'else':
        // Only reached by finishing the block above it, so the Otherwise part is skipped.
        pc = end.get(opener.get(pc)!)!;
        break;
      case 'repeat':
        if (result) {
          rounds.set(pc, (rounds.get(pc) ?? 0) + 1);
          pc++;
        } else {
          rounds.delete(pc);
          pc = end.get(pc)! + 1;
        }
        break;
      case 'end': {
        const start = opener.get(pc)!;
        pc = steps[start]!.type === 'repeat' ? start : pc + 1;
        break;
      }
      default:
        pc++;
    }
  }
}
