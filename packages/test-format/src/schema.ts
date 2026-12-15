import { z } from 'zod';

/** Bump when the stored shape changes, and add a migration in migrate.ts. */
export const CURRENT_SCHEMA_VERSION = 1;

export const LOCATOR_KINDS = ['testId', 'role', 'label', 'text', 'css'] as const;
export type LocatorKind = (typeof LOCATOR_KINDS)[number];

/** One way to find an element. `name` is the accessible name for role locators. */
export const LocatorSchema = z.object({
  kind: z.enum(LOCATOR_KINDS),
  value: z.string().min(1, 'Enter how to find the element.').max(500),
  name: z.string().max(200).optional(),
  /** Set when a person chose this locator to be tried first (for example after self-healing). */
  pinned: z.boolean().optional(),
});

/** Locators ranked by stability: the exporter uses the first; the rest are kept for future self-healing. */
export const TargetSchema = z.object({
  description: z.string().max(200).optional(),
  locators: z.array(LocatorSchema).min(1, 'Add at least one way to find the element.').max(10),
});

const base = {
  id: z.string().min(1).max(64),
  /** Optional plain-language note shown instead of the generated sentence. */
  note: z.string().max(300).optional(),
};
const text = z.string().max(2000);

export const STEP_TYPES = [
  'navigate',
  'click',
  'fill',
  'select',
  'check',
  'hover',
  'pressKey',
  'waitFor',
  'assertVisible',
  'assertText',
  'assertUrl',
  'assertValue',
  'useStepGroup',
  'setVariable',
] as const;
export type StepType = (typeof STEP_TYPES)[number];

export const StepSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('navigate'), url: text.min(1, 'Enter a web address.') }),
  z.object({ ...base, type: z.literal('click'), target: TargetSchema }),
  z.object({ ...base, type: z.literal('fill'), target: TargetSchema, value: text }),
  z.object({ ...base, type: z.literal('select'), target: TargetSchema, option: text.min(1) }),
  z.object({ ...base, type: z.literal('check'), target: TargetSchema, checked: z.boolean() }),
  z.object({ ...base, type: z.literal('hover'), target: TargetSchema }),
  z.object({
    ...base,
    type: z.literal('pressKey'),
    key: z.string().min(1).max(50),
    target: TargetSchema.optional(),
  }),
  z.object({
    ...base,
    type: z.literal('waitFor'),
    /** Wait for an element to appear, or for a fixed time when no target is given. */
    target: TargetSchema.optional(),
    milliseconds: z.number().int().min(0).max(120_000).optional(),
  }),
  z.object({ ...base, type: z.literal('assertVisible'), target: TargetSchema }),
  z.object({
    ...base,
    type: z.literal('assertText'),
    target: TargetSchema,
    text,
    match: z.enum(['contains', 'equals']).default('contains'),
  }),
  z.object({
    ...base,
    type: z.literal('assertUrl'),
    url: text.min(1),
    match: z.enum(['contains', 'equals']).default('contains'),
  }),
  z.object({ ...base, type: z.literal('assertValue'), target: TargetSchema, value: text }),
  z.object({ ...base, type: z.literal('useStepGroup'), stepGroupId: z.string().min(1) }),
  z.object({
    ...base,
    type: z.literal('setVariable'),
    name: z
      .string()
      .regex(
        /^[A-Za-z_][A-Za-z0-9_]*$/,
        'Use letters, numbers and underscores; start with a letter.',
      ),
    value: text,
  }),
]);
export type Step = z.output<typeof StepSchema>;
export type StepInput = z.input<typeof StepSchema>;
export type Target = z.output<typeof TargetSchema>;
export type Locator = z.output<typeof LocatorSchema>;

const StepList = z
  .array(StepSchema)
  .max(1000)
  .refine((steps) => new Set(steps.map((x) => x.id)).size === steps.length, {
    message: 'Every step needs its own id.',
  });

/** What a step group stores: just steps. */
export const StepGroupDefinitionSchema = z.object({
  schemaVersion: z.number().int().min(1),
  steps: StepList,
});
export type StepGroupDefinition = z.output<typeof StepGroupDefinitionSchema>;

export const TestDefinitionSchema = StepGroupDefinitionSchema.extend({
  /** When set, the test runs once for every row of this data table; columns become {{variables}}. */
  dataTableId: z.string().min(1).max(64).optional(),
});
export type TestDefinition = z.output<typeof TestDefinitionSchema>;

export const emptyDefinition = (): TestDefinition => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  steps: [],
});
