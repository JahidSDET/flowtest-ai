import { StepSchema, type Step } from '@flowtest/test-format';

/**
 * Checks steps an AI wrote. Valid steps get fresh ids (the AI may repeat or invent ids); invalid ones,
 * and step groups that do not exist in the project, are dropped with a note in plain words.
 */
export function sanitizeSteps(
  raw: unknown[],
  groupIds: ReadonlySet<string>,
  idPrefix = 'ai',
): { steps: Step[]; notes: string[] } {
  const steps: Step[] = [];
  const notes: string[] = [];
  raw.forEach((item, i) => {
    const candidate =
      item && typeof item === 'object'
        ? { ...(item as Record<string, unknown>), id: `${idPrefix}-${i + 1}` }
        : item;
    const parsed = StepSchema.safeParse(candidate);
    if (!parsed.success) {
      const why = parsed.error.issues[0]?.message ?? 'it was not a valid step';
      notes.push(
        `Step ${i + 1} was left out because ${why.charAt(0).toLowerCase()}${why.slice(1).replace(/\.$/, '')}.`,
      );
      return;
    }
    if (parsed.data.type === 'useStepGroup' && !groupIds.has(parsed.data.stepGroupId)) {
      notes.push(`Step ${i + 1} was left out because it uses a step group that does not exist.`);
      return;
    }
    steps.push(parsed.data);
  });
  return { steps, notes };
}
