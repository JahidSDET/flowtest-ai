import { z } from 'zod';
import { findBlockError } from './blocks.js';
import { ExtractSchema } from './extract.js';
import { GENERATE_KINDS, RandomOptionsShape, randomStepProblems } from './random.js';

/** Bump when the stored shape changes, and add a migration in migrate.ts. */
export const CURRENT_SCHEMA_VERSION = 5;

/** The attribute Playwright's getByTestId reads unless a project sets another one. */
export const DEFAULT_TEST_ID_ATTRIBUTE = 'data-testid';
/** Attribute names a project may use for test ids. */
export const TEST_ID_ATTRIBUTE_PATTERN = /^data-[a-z][a-z0-9-]*$/;

export const LOCATOR_KINDS = [
  'testId',
  'role',
  'label',
  'placeholder',
  'altText',
  'title',
  'text',
  'css',
] as const;
export type LocatorKind = (typeof LOCATOR_KINDS)[number];

/** One way to find an element. `name` is the accessible name for role locators. */
export const LocatorSchema = z.object({
  kind: z.enum(LOCATOR_KINDS),
  value: z.string().min(1, 'Enter how to find the element.').max(500),
  name: z.string().max(200).optional(),
  /**
   * Match the whole text, not just part of it (Playwright matches role names, labels, text,
   * placeholders, alt text and titles case-insensitively and by substring unless `exact` is set).
   */
  exact: z.boolean().optional(),
  /** Set when a person chose this locator to be tried first (for example after self-healing). */
  pinned: z.boolean().optional(),
});

/** Locators ranked by stability: the exporter uses the first; the rest are kept for future self-healing. */
export const TargetSchema = z.object({
  description: z.string().max(200).optional(),
  /**
   * Set when this step points at a page element (Phase 4). `locators` is then a copy of the
   * element's locators at save time: runs and exports use the element's current ones, and
   * readers that do not know elements (older installs) still work from the copy.
   */
  elementId: z.string().max(64).optional(),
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
  'dragDrop',
  'switchTab',
  'closeTab',
  'doubleTap',
  'longPress',
  'swipe',
  'rotate',
  'uploadFile',
  'downloadFile',
  'pressKey',
  'waitFor',
  'assertVisible',
  'assertText',
  'assertUrl',
  'assertTitle',
  'assertValue',
  'assertHidden',
  'assertCount',
  'assertDisabled',
  'useStepGroup',
  'setVariable',
  'generateValue',
  'saveValue',
  'extractText',
  'addNote',
  'apiToken',
  'apiRequest',
  'apiAssert',
  'callApiTest',
  'custom',
  'if',
  'else',
  'repeat',
  'end',
] as const;
export type StepType = (typeof STEP_TYPES)[number];

/** Steps made with a finger. They need a run on a phone (iPhone or Android). */
export const TOUCH_STEPS = [
  'doubleTap',
  'longPress',
  'swipe',
  'rotate',
] as const satisfies StepType[];
export const isTouchStep = (type: StepType): boolean =>
  (TOUCH_STEPS as readonly StepType[]).includes(type);
/** The way the finger moves: swiping up scrolls a page down. */
export const SWIPE_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
/** How far the finger moves, in percent of the element or the screen. */
export const SWIPE_DISTANCES = { short: 30, normal: 60, long: 85 } as const;

export const API_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const NameValue = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200),
  value: z.string().max(2000),
});
const varName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, numbers and underscores; start with a letter.');
export const ApiAuthSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bearer'), token: z.string().max(2000) }),
  z.object({
    kind: z.literal('basic'),
    username: z.string().max(500),
    password: z.string().max(500),
  }),
  z.object({
    kind: z.literal('apiKey'),
    name: z.string().min(1).max(200),
    value: z.string().max(2000),
    in: z.enum(['header', 'query']).default('header'),
  }),
]);
/** A value kept from the response for later steps: a JSON path like $.data.id, a header, or the status. */
export const ApiSaveSchema = z.object({
  variable: varName,
  from: z.enum(['jsonPath', 'header', 'status']),
  path: z.string().max(500).default(''),
});
export const API_CHECKS = ['status', 'header', 'jsonPath', 'responseTime'] as const;
export const API_COMPARES = [
  'equals',
  'contains',
  'exists',
  'lessThan',
  'notEquals',
  'notExists',
  'greaterThan',
  'matches',
  'lengthEquals',
  'oneOf',
  'jsonSchema',
  'inRange',
  'isType',
  'lengthAtLeast',
  'lengthAtMost',
  'everyHas',
] as const;

/** The largest file an upload step can carry, in bytes (the file is stored inside the test). */
export const MAX_UPLOAD_BYTES = 1_000_000;
/** A file name with no folder part and none of the characters that systems refuse. */
const fileName = z
  .string()
  .trim()
  .min(1, 'Enter a file name, for example report.pdf.')
  .max(200)
  .refine((n) => !/[\\/:*?"<>|]/.test(n) && ![...n].some((c) => c.charCodeAt(0) < 32), {
    message: 'A file name cannot hold / \\ : * ? " < > | or line breaks.',
  });
export const UploadFileSchema = z.object({
  name: fileName,
  /** The type the browser reports, for example text/csv. Worked out from the name when left out. */
  mimeType: z.string().max(100).optional(),
  /** The file itself: plain text, or base64 for binary files. */
  content: z.string().max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4),
  encoding: z.enum(['text', 'base64']).default('text'),
});
export type UploadFile = z.output<typeof UploadFileSchema>;

const MIME: Record<string, string> = {
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  xml: 'application/xml',
  html: 'text/html',
  zip: 'application/zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
/** The type to report for an uploaded file: the one set on the step, else worked out from the ending. */
export function uploadMimeType(file: { name: string; mimeType?: string | undefined }): string {
  if (file.mimeType) return file.mimeType;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? 'application/octet-stream';
}

/** What an "If" step looks at. `text` is the text, address part or value to compare with. */
export const CONDITION_KINDS = [
  'visible',
  'notVisible',
  'textContains',
  'urlContains',
  'variableEquals',
] as const;
export const ConditionSchema = z.object({
  kind: z.enum(CONDITION_KINDS),
  /** The element, for visible, notVisible and textContains. */
  target: TargetSchema.optional(),
  /** The variable name, for variableEquals. */
  name: z.string().max(100).optional(),
  text: text.default(''),
});
export type Condition = z.output<typeof ConditionSchema>;
/** The most rounds a Repeat step may run, so a loop can never run forever. */
export const MAX_REPEAT = 50;

export const StepSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('navigate'), url: text.min(1, 'Enter a web address.') }),
  z.object({ ...base, type: z.literal('click'), target: TargetSchema }),
  z.object({ ...base, type: z.literal('fill'), target: TargetSchema, value: text }),
  z.object({ ...base, type: z.literal('select'), target: TargetSchema, option: text.min(1) }),
  z.object({ ...base, type: z.literal('check'), target: TargetSchema, checked: z.boolean() }),
  z.object({ ...base, type: z.literal('hover'), target: TargetSchema }),
  z.object({
    ...base,
    type: z.literal('dragDrop'),
    /** The element that is picked up. */
    target: TargetSchema,
    /** The element it is dropped on. */
    to: TargetSchema,
  }),
  z.object({
    ...base,
    type: z.literal('switchTab'),
    /** The newest tab or window that opened, or the first one (the one the test started in). */
    which: z.enum(['newest', 'first']).default('newest'),
    /** Pick the tab whose address contains this text instead. May hold {{variables}}. */
    urlContains: z.string().max(500).optional(),
  }),
  z.object({ ...base, type: z.literal('closeTab') }),
  z.object({ ...base, type: z.literal('doubleTap'), target: TargetSchema }),
  z.object({
    ...base,
    type: z.literal('longPress'),
    target: TargetSchema,
    /** How long the finger stays down. */
    milliseconds: z.number().int().min(300).max(10_000).default(800),
  }),
  z.object({
    ...base,
    type: z.literal('swipe'),
    /** The way the finger moves. "up" scrolls the page down; "left" shows the next card of a carousel. */
    direction: z.enum(SWIPE_DIRECTIONS),
    /** Swipe on this element, for example a carousel. The middle of the screen when left out. */
    target: TargetSchema.optional(),
    distance: z.enum(['short', 'normal', 'long']).default('normal'),
  }),
  z.object({
    ...base,
    type: z.literal('rotate'),
    orientation: z.enum(['portrait', 'landscape']),
  }),
  z.object({
    ...base,
    type: z.literal('uploadFile'),
    /** The file field (an input of type file). */
    target: TargetSchema,
    file: UploadFileSchema,
  }),
  z.object({
    ...base,
    type: z.literal('downloadFile'),
    /** The button or link that starts the download. The step clicks it and waits for the file. */
    target: TargetSchema,
    /** Check the file name; leave empty to accept any name. May hold {{variables}}. */
    fileName: z.string().max(200).default(''),
    fileNameMatch: z.enum(['contains', 'equals']).default('contains'),
    /** Check the file type by its ending, for example pdf or csv (without the dot). */
    extension: z
      .string()
      .max(20)
      .regex(/^[A-Za-z0-9]*$/, 'Type only the ending, for example pdf.')
      .default(''),
    minBytes: z.number().int().min(0).max(2_000_000_000).optional(),
    maxBytes: z.number().int().min(0).max(2_000_000_000).optional(),
    /** Keep the downloaded file's name as {{name}} for later steps. */
    saveName: varName.optional(),
  }),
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
  z.object({
    ...base,
    type: z.literal('assertTitle'),
    /** The text the page title (the browser tab's name) must have or contain. */
    text: text.min(1),
    match: z.enum(['contains', 'equals']).default('contains'),
  }),
  z.object({ ...base, type: z.literal('assertValue'), target: TargetSchema, value: text }),
  z.object({ ...base, type: z.literal('assertHidden'), target: TargetSchema }),
  z.object({
    ...base,
    type: z.literal('assertCount'),
    /** How many elements match the target. */
    target: TargetSchema,
    compare: z.enum(['equals', 'atLeast', 'atMost']).default('equals'),
    count: z.number().int().min(0).max(100_000),
  }),
  z.object({
    ...base,
    type: z.literal('assertDisabled'),
    target: TargetSchema,
    state: z.enum(['disabled', 'enabled']).default('disabled'),
  }),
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
  z.object({
    ...base,
    type: z.literal('generateValue'),
    /** What to make. Later steps use the value as {{name}}; it stays the same for the whole run. */
    kind: z.enum(GENERATE_KINDS),
    name: varName,
    /** Length, range, days or domain, for the kinds that use them. */
    ...RandomOptionsShape,
  }),
  z.object({
    ...base,
    type: z.literal('addNote'),
    /** Shown in the run report at this step. May hold saved values, for example "Order created: {{orderNumber}}". */
    text: z.string().min(1, 'Write the note.').max(1000),
  }),
  z.object({
    ...base,
    type: z.literal('extractText'),
    /** The long text to cut a part from. Usually a saved value such as {{message}}, or typed text. */
    source: z.string().min(1, 'Choose or type the text to take a part from.').max(5000),
    keep: ExtractSchema,
    /** The name of the new value; later steps use it as {{name}}. A new run replaces the old value. */
    name: varName,
    /** What to do when nothing matches: stop with a clear message, or save an empty value. */
    whenMissing: z.enum(['fail', 'empty']).default('fail'),
    saveGlobal: z.boolean().default(false),
    secret: z.boolean().default(false),
  }),
  z.object({
    ...base,
    type: z.literal('saveValue'),
    /** The element whose text is read. */
    target: TargetSchema,
    /** Later steps use it as {{name}}. A new run replaces the old value. */
    name: varName,
    /** Read what the element shows, or what is typed in a field. */
    source: z.enum(['text', 'value']).default('text'),
    /** Keep only a part of what was read, for example the number in "Order number 555". */
    keep: ExtractSchema.optional(),
    /** Also keep it as a project value so other tests can use it. Each run replaces it. */
    saveGlobal: z.boolean().default(false),
    /** Hide the value in results and logs (for tokens and the like). */
    secret: z.boolean().default(false),
  }),
  z.object({
    ...base,
    type: z.literal('apiRequest'),
    method: z.enum(API_METHODS).default('GET'),
    /** Full address, or a path that starts from the environment's base URL. */
    url: text.min(1, 'Enter a web address or a path.'),
    headers: z.array(NameValue).max(50).default([]),
    query: z.array(NameValue).max(50).default([]),
    body: z
      .object({ kind: z.enum(['json', 'text', 'form']), content: z.string().max(100_000) })
      .optional(),
    auth: ApiAuthSchema.optional(),
    save: z.array(ApiSaveSchema).max(20).default([]),
    /** How long to wait for an answer, 1 to 120 seconds. Left out, the run's step timeout (15 seconds) applies. */
    timeoutSeconds: z.number().int().min(1).max(120).optional(),
    /** Off keeps a 301/302/307 answer as it is, so a test can check the redirect itself. */
    followRedirects: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal('apiToken'),
    /** client_credentials for a service; password for a user's own sign-in. */
    grant: z.enum(['clientCredentials', 'password']).default('clientCredentials'),
    tokenUrl: text.min(1, 'Enter the address that hands out tokens.'),
    /** Keep the id and secret as environment secrets and write them here as {{CLIENT_SECRET}}. */
    clientId: z.string().max(500).default(''),
    clientSecret: z.string().max(2000).default(''),
    username: z.string().max(500).default(''),
    password: z.string().max(2000).default(''),
    /** Space-separated scopes; empty asks for the default ones. */
    scope: z.string().max(500).default(''),
    /** The token is kept in this variable (hidden in reports) and used as {{name}} by later steps. */
    name: varName.default('token'),
  }),
  z.object({
    ...base,
    type: z.literal('apiAssert'),
    /** Checks the response of the most recent API request step. */
    check: z.enum(API_CHECKS),
    /** Header name for `header`, JSON path such as $.data.id for `jsonPath`. */
    path: z.string().max(500).default(''),
    compare: z.enum(API_COMPARES).default('equals'),
    /** For `oneOf`, a comma-separated list; for `matches`, a regular expression; for `jsonSchema`, the schema. */
    expected: z.string().max(20_000).default(''),
  }),
  z.object({
    ...base,
    type: z.literal('callApiTest'),
    /** An API test, from an API project in the same organization, that runs first. Its saved values become variables here. */
    testId: z.string().min(1).max(64),
    /** Shown in the editor when the test is not readable any more. */
    testName: z.string().max(200).optional(),
  }),
  /**
   * Runs a custom step or check a project owner or admin wrote under Runs > Create steps and checks.
   * The step only points at a published version; the code is never stored in the test.
   */
  z.object({
    ...base,
    type: z.literal('custom'),
    itemId: z.string().min(1).max(64),
    /** The published version this step runs. A newer version is used only after the step is updated. */
    version: z.number().int().min(1),
    /** Shown in the editor and the report when the item is not readable any more. */
    name: z.string().max(200),
    kind: z.enum(['step', 'check']).default('step'),
    /** Values for the inputs the item asks for. May hold {{variables}}. */
    inputs: z.record(z.string().max(100), z.string().max(2000)).default({}),
  }),
  /** Starts a block that runs only when the condition holds. Closed by `end`; may have one `else`. */
  z.object({ ...base, type: z.literal('if'), condition: ConditionSchema }),
  z.object({ ...base, type: z.literal('else') }),
  /** Starts a block that runs up to `times` rounds, or until `until` is visible. Closed by `end`. */
  z.object({
    ...base,
    type: z.literal('repeat'),
    times: z.number().int().min(1).max(MAX_REPEAT).default(3),
    until: TargetSchema.optional(),
  }),
  z.object({ ...base, type: z.literal('end') }),
]);
export type Step = z.output<typeof StepSchema>;
export type StepInput = z.input<typeof StepSchema>;
export type Target = z.output<typeof TargetSchema>;
export type Locator = z.output<typeof LocatorSchema>;

const StepList = z
  .array(StepSchema)
  .max(1000)
  .superRefine((steps, ctx) => {
    const bad = findBlockError(steps);
    if (bad) ctx.addIssue({ code: 'custom', message: bad.message, path: [bad.index] });
    steps.forEach((step, index) => {
      const wrong = randomStepProblems(step);
      if (wrong) ctx.addIssue({ code: 'custom', message: wrong, path: [index] });
    });
  })
  .refine((steps) => new Set(steps.map((x) => x.id)).size === steps.length, {
    message: 'Every step needs its own id.',
  });

/** What a step group stores: just steps. */
export const StepGroupDefinitionSchema = z.object({
  schemaVersion: z.number().int().min(1),
  steps: StepList,
});
export type StepGroupDefinition = z.output<typeof StepGroupDefinitionSchema>;

/** Part of a data table: one row by its number, or every row that has a value in a column. */
export const DataRowsSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('number'), number: z.number().int().min(1).max(1000) }),
  z.object({
    kind: z.literal('match'),
    column: z.string().min(1, 'Choose a column.').max(80),
    value: z.string().max(1000),
  }),
]);
export type DataRows = z.output<typeof DataRowsSchema>;

/** Header names the browser or the network layer sets itself; changing them breaks requests. */
export const BLOCKED_HEADER_NAMES = [
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'keep-alive',
  'expect',
] as const;
export const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
export const MAX_HEADER_RULES = 30;

/** One request header to set or remove, either on an environment or (as an override) on one test. */
export const HeaderNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the header name, for example X-Env.')
  .max(100)
  .regex(HEADER_NAME_PATTERN, 'A header name uses letters, numbers and dashes only.')
  .refine(
    (n) => !(BLOCKED_HEADER_NAMES as readonly string[]).includes(n.toLowerCase()),
    'That header is set by the browser itself and cannot be changed. Choose another one.',
  );
export const HeaderValueSchema = z
  .string()
  .max(4000)
  .refine(
    (v) => ![...v].some((c) => (c < ' ' && c !== '\t') || c === '\u007f'),
    'A header value must be on one line.',
  );

/**
 * A header rule inside a test. The value may use {{variables}}, so secrets stay in the project's
 * secret variables. A test rule replaces the environment rule with the same name.
 */
export const TestHeaderSchema = z.object({
  name: HeaderNameSchema,
  action: z.enum(['set', 'remove']).default('set'),
  value: HeaderValueSchema.default(''),
  enabled: z.boolean().default(true),
});
export type TestHeader = z.output<typeof TestHeaderSchema>;

export const TestDefinitionSchema = StepGroupDefinitionSchema.extend({
  /** Request headers added, changed or removed for this test only, on top of the environment's. */
  headers: z.array(TestHeaderSchema).max(MAX_HEADER_RULES).optional(),
  /** When set, the test runs once for every row of this data table; columns become {{variables}}. */
  dataTableId: z.string().min(1).max(64).optional(),
  /** Only these rows of the data table; left out, every row runs. */
  dataRows: DataRowsSchema.optional(),
});
export type TestDefinition = z.output<typeof TestDefinitionSchema>;

export const emptyDefinition = (): TestDefinition => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  steps: [],
});
