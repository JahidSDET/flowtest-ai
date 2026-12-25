import {
  CUSTOM_KINDS,
  CustomInputsSchema,
  HeaderNameSchema,
  HeaderValueSchema,
  MAX_CUSTOM_CODE,
  MAX_HEADER_RULES,
  StepGroupDefinitionSchema,
  TargetSchema,
  TEST_ID_ATTRIBUTE_PATTERN,
  TestDefinitionSchema,
} from '@flowtest/test-format';
import { BROWSER_NAMES, VIEWPORTS } from './runs.js';
import { z } from './zod.js';

const Name = (what: string) =>
  z.string().trim().min(1, `Enter a name for the ${what}.`).max(120, 'Use at most 120 characters.');
const Description = z.string().trim().max(2000).nullable();
const Iso = z.string();
const TestIdAttribute = z
  .string()
  .trim()
  .max(60)
  .regex(
    TEST_ID_ATTRIBUTE_PATTERN,
    'Use an attribute that starts with data-, such as data-testid, data-cy or data-qa.',
  );

// ---- projects ----
export const PROJECT_KINDS = ['UI', 'API'] as const;
export const PROJECT_HEALTH = ['PASSING', 'FLAKY', 'FAILING', 'NO_RUNS'] as const;
export type ProjectHealth = (typeof PROJECT_HEALTH)[number];
export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** UI projects test pages in a browser; API projects hold request tests only. Chosen when the project is made. */
  kind: z.enum(PROJECT_KINDS),
  description: z.string().nullable(),
  archived: z.boolean(),
  testCount: z.number().int(),
  environmentCount: z.number().int(),
  /** From the last 20 finished runs: passing, flaky (some failures), failing, or no runs yet. */
  health: z.enum(PROJECT_HEALTH),
  /** Percent of the last 20 finished runs that passed; null when there are none. */
  passRate: z.number().int().nullable(),
  /** Used by runs that do not choose a browser or screen size. */
  defaultBrowser: z.enum(BROWSER_NAMES),
  defaultViewport: z.enum(VIEWPORTS),
  /** False means recorders save the steps only, with no screenshot for each one. */
  captureScreenshots: z.boolean(),
  /** True keeps a video of passing tests too. Failed tests always keep one. */
  recordPassedVideo: z.boolean(),
  /** What runs do when a step's best locator finds nothing: off, suggest, or heal and carry on. */
  selfHealing: z.enum(['off', 'suggest', 'heal']),
  /** The attribute that holds test ids in this project's app, such as data-testid, data-cy or data-qa. */
  testIdAttribute: TestIdAttribute,
  /** False keeps no API response bodies in run results; status, headers, size and time are still kept. */
  storeApiBodies: z.boolean(),
  /** The test that signs in. Tests that start signed in reuse its saved login. Null: none chosen. */
  signInTestId: z.string().nullable(),
  createdAt: Iso,
  updatedAt: Iso,
});
export const ProjectListSchema = z.object({ items: z.array(ProjectSchema) });
export const ProjectListQuerySchema = z.object({
  status: z.enum(['active', 'archived', 'all']).optional(),
  q: z.string().max(120).optional(),
});
export const CreateProjectSchema = z.object({
  name: Name('project'),
  kind: z.enum(PROJECT_KINDS).default('UI'),
  description: Description.optional(),
});
export const UpdateProjectSchema = z.object({
  captureScreenshots: z.boolean().optional(),
  /** Owners and Admins only. */
  recordPassedVideo: z.boolean().optional(),
  selfHealing: z.enum(['off', 'suggest', 'heal']).optional(),
  testIdAttribute: TestIdAttribute.optional(),
  storeApiBodies: z.boolean().optional(),
  defaultBrowser: z.enum(BROWSER_NAMES).optional(),
  defaultViewport: z.enum(VIEWPORTS).optional(),
  name: Name('project').optional(),
  description: Description.optional(),
});

export const SetSignInSchema = z.object({
  /** A test of this project that signs in, or null to turn the saved login off. */
  testId: z.string().nullable(),
});

// ---- environments and variables ----
const BaseUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Enter a full web address that starts with http:// or https://, for example https://staging.example.com.');
export const EnvironmentSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  /** Login name for the site under test; steps read it as {{username}}. */
  username: z.string().nullable(),
  /** The password is write-only: it is never returned, only whether one is saved. */
  hasPassword: z.boolean(),
  isDefault: z.boolean(),
});
export const EnvironmentListSchema = z.object({ items: z.array(EnvironmentSchema) });
export const CreateEnvironmentSchema = z.object({
  name: Name('environment'),
  baseUrl: BaseUrl,
  /** Empty clears it. */
  username: z.string().trim().max(200).optional(),
  /** Write-only and stored encrypted. Leave it out to keep the saved password; an empty string removes it. */
  password: z.string().max(1000).optional(),
  isDefault: z.boolean().optional(),
});
export const UpdateEnvironmentSchema = CreateEnvironmentSchema.partial();

// ---- request headers of an environment ----
export const HEADER_APPLIES_TO = ['site', 'all'] as const;
/** Secret values are never returned: `value` is null and `hasValue` says whether one is stored. */
export const EnvironmentHeaderSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** "set" adds or replaces the header, "remove" takes it off every request. */
  action: z.enum(['set', 'remove']),
  value: z.string().nullable(),
  hasValue: z.boolean(),
  isSecret: z.boolean(),
  enabled: z.boolean(),
  /** "site" = only requests to the environment's own address (the safe default); "all" = every address. */
  appliesTo: z.enum(HEADER_APPLIES_TO),
});
export const EnvironmentHeaderListSchema = z.object({ items: z.array(EnvironmentHeaderSchema) });
/**
 * The whole list is saved at once, in order. For a secret header that is already saved, leave `value` out
 * and send its `id` to keep the stored value.
 */
export const SetEnvironmentHeadersSchema = z.object({
  headers: z
    .array(
      z.object({
        id: z.string().max(64).optional(),
        name: HeaderNameSchema,
        action: z.enum(['set', 'remove']).default('set'),
        value: HeaderValueSchema.optional(),
        isSecret: z.boolean().default(false),
        enabled: z.boolean().default(true),
        appliesTo: z.enum(HEADER_APPLIES_TO).default('site'),
      }),
    )
    .max(MAX_HEADER_RULES, `Use at most ${String(MAX_HEADER_RULES)} headers.`),
});

export const VARIABLE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const VariableKey = z
  .string()
  .trim()
  .min(1, 'Enter a variable name.')
  .max(80)
  .regex(VARIABLE_KEY, 'Use letters, numbers and underscores, and start with a letter.');
/** Secret values are never returned: `value` is null and `hasValue` says whether one is stored. */
export const VariableSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  environmentId: z.string().nullable(),
  key: z.string(),
  value: z.string().nullable(),
  isSecret: z.boolean(),
  hasValue: z.boolean(),
});
export const VariableListSchema = z.object({ items: z.array(VariableSchema) });
export const VariableListQuerySchema = z.object({ environmentId: z.string().optional() });
export const CreateVariableSchema = z.object({
  key: VariableKey,
  value: z.string().max(5000),
  isSecret: z.boolean().default(false),
  environmentId: z.string().nullable().optional(),
});
export const UpdateVariableSchema = z.object({
  key: VariableKey.optional(),
  value: z.string().max(5000).optional(),
  isSecret: z.boolean().optional(),
});
/** Many variables at once, for one environment or shared by all (environmentId null). Existing names get the new value. */
export const SaveVariablesSchema = z.object({
  environmentId: z.string().nullable().optional(),
  variables: z
    .array(
      z.object({
        key: VariableKey,
        value: z.string().max(5000),
        isSecret: z.boolean().default(false),
      }),
    )
    .min(1, 'Enter at least one variable.')
    .max(200, 'Save at most 200 variables at a time.'),
});
export const SaveVariablesResultSchema = z.object({
  created: z.number(),
  updated: z.number(),
});
export const RevealedVariableSchema = z.object({ id: z.string(), value: z.string() });

// ---- suites ----
export const SuiteSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  position: z.number().int(),
  testCount: z.number().int(),
  /** Run the tests one after another in their listed order. */
  ordered: z.boolean(),
  /** With ordered runs: skip the remaining tests once one did not pass. */
  stopOnFailure: z.boolean(),
  /** The test that signs in; the other tests of a suite run start already signed in. Null: none. */
  loginTestId: z.string().nullable(),
});
export const SuiteListSchema = z.object({ items: z.array(SuiteSchema) });
export const CreateSuiteSchema = z.object({
  name: Name('suite'),
  parentId: z.string().nullable().optional(),
});
export const UpdateSuiteSchema = z.object({
  name: Name('suite').optional(),
  /** Moving a suite under another suite; null moves it to the top level. */
  parentId: z.string().nullable().optional(),
  ordered: z.boolean().optional(),
  stopOnFailure: z.boolean().optional(),
  /** A test of this suite that signs in; null turns the saved login off. */
  loginTestId: z.string().nullable().optional(),
});
export const ReorderSchema = z.object({
  /** Parent suite (for suites) or containing suite (for tests); null is the top level. */
  parentId: z.string().nullable().optional(),
  orderedIds: z.array(z.string()).min(1).max(1000),
});

// ---- tags ----
export const TagSchema = z.object({ id: z.string(), name: z.string(), color: z.string() });
export const TagListSchema = z.object({ items: z.array(TagSchema) });
export const CreateTagSchema = z.object({
  name: Name('tag').max(40),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a color like #2563eb.')
    .optional(),
});

// ---- tests ----
export const TEST_STATUSES = ['DRAFT', 'READY', 'DEPRECATED'] as const;
export const TestStatusSchema = z.enum(TEST_STATUSES);
export const TestSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  suiteId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  status: TestStatusSchema,
  archived: z.boolean(),
  position: z.number().int(),
  currentVersion: z.number().int(),
  tags: z.array(TagSchema),
  /** Made through the Claude connector. */
  createdByClaude: z.boolean(),
  /** Made by Claude and no person has approved it yet. */
  reviewNeeded: z.boolean(),
  /** Starts already signed in, using the project's sign-in test. */
  startSignedIn: z.boolean(),
  updatedAt: Iso,
});
export const TestListSchema = z.object({
  items: z.array(TestSummarySchema),
  nextCursor: z.string().nullable(),
});
export const TestListQuerySchema = z.object({
  q: z.string().max(120).optional(),
  status: TestStatusSchema.optional(),
  tagId: z.string().optional(),
  /** A suite id, or "none" for tests that are not in a suite. */
  suiteId: z.string().optional(),
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const TestVersionSchema = z.object({
  version: z.number().int(),
  schemaVersion: z.number().int(),
  note: z.string().nullable(),
  createdById: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: Iso,
});
export const TestVersionWithDefinitionSchema = TestVersionSchema.extend({
  definition: TestDefinitionSchema,
});
export const TestVersionListSchema = z.object({ items: z.array(TestVersionSchema) });
export const TestDetailSchema = TestSummarySchema.extend({
  definition: TestDefinitionSchema,
});
export const CreateTestSchema = z.object({
  name: Name('test'),
  description: Description.optional(),
  suiteId: z.string().nullable().optional(),
  status: TestStatusSchema.optional(),
  tagIds: z.array(z.string()).max(50).optional(),
  definition: TestDefinitionSchema.optional(),
  startSignedIn: z.boolean().optional(),
  /** Shown in the history for version 1. Default: Created. */
  note: z.string().trim().max(300).optional(),
});
export const UpdateTestSchema = z.object({
  name: Name('test').optional(),
  description: Description.optional(),
  suiteId: z.string().nullable().optional(),
  status: TestStatusSchema.optional(),
  tagIds: z.array(z.string()).max(50).optional(),
  startSignedIn: z.boolean().optional(),
});
export const SaveVersionSchema = z.object({
  definition: TestDefinitionSchema,
  note: z.string().trim().max(300).optional(),
  /** The version you were editing. If someone saved a newer one, the save is refused instead of overwriting it. */
  baseVersion: z.number().int().min(1).optional(),
});
export const SaveVersionResultSchema = z.object({
  /** False when the steps are identical to the current version, so no new version was added. */
  changed: z.boolean(),
  version: TestVersionSchema,
});
export const BulkTestsSchema = z.object({
  testIds: z.array(z.string()).min(1, 'Select at least one test.').max(200),
  action: z.enum([
    'archive',
    'unarchive',
    'delete',
    'move',
    'setStatus',
    'addTag',
    'removeTag',
    'setSignedIn',
  ]),
  signedIn: z.boolean().optional(),
  suiteId: z.string().nullable().optional(),
  status: TestStatusSchema.optional(),
  tagId: z.string().optional(),
});
export const BulkResultSchema = z.object({ updated: z.number().int() });

// ---- step groups ----
export const StepGroupSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  archived: z.boolean(),
  currentVersion: z.number().int(),
  stepCount: z.number().int(),
  updatedAt: Iso,
});
export const StepGroupDetailSchema = StepGroupSummarySchema.extend({
  definition: StepGroupDefinitionSchema,
});
export const StepGroupListSchema = z.object({ items: z.array(StepGroupSummarySchema) });
export const StepGroupListQuerySchema = z.object({
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  q: z.string().max(120).optional(),
});
export const CreateStepGroupSchema = z.object({
  name: Name('step group'),
  description: Description.optional(),
  definition: StepGroupDefinitionSchema.optional(),
});
export const UpdateStepGroupSchema = z.object({
  name: Name('step group').optional(),
  description: Description.optional(),
});
export const SaveStepGroupVersionSchema = SaveVersionSchema.extend({
  definition: StepGroupDefinitionSchema,
});
export const StepGroupVersionWithDefinitionSchema = TestVersionSchema.extend({
  definition: StepGroupDefinitionSchema,
});

// ---- data tables ----
const DataColumn = z
  .string()
  .trim()
  .min(1, 'Every column needs a name.')
  .max(80)
  .regex(
    VARIABLE_KEY,
    'Use letters, numbers and underscores in column names, and start with a letter.',
  );
const DataRow = z.record(z.string(), z.string().max(1000, 'Keep each cell under 1000 characters.'));
const TableBody = {
  name: Name('data table'),
  columns: z
    .array(DataColumn)
    .min(1, 'Add at least one column.')
    .max(50, 'Use at most 50 columns.')
    .refine((c) => new Set(c).size === c.length, 'Column names must be different from each other.'),
  rows: z.array(DataRow).max(1000, 'Use at most 1000 rows.'),
};
export const DataTableSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  columns: z.array(z.string()),
  rowCount: z.number().int(),
  /** The tests whose newest version uses this table, archived ones included. */
  usedBy: z.array(z.object({ id: z.string(), name: z.string(), archived: z.boolean() })),
  updatedAt: Iso,
});
/** A table that tests use is only deleted with force=true, after the person saw which tests break. */
export const DeleteDataTableQuerySchema = z.object({
  force: z.enum(['true', 'false']).optional(),
});
export const DataTableDetailSchema = DataTableSummarySchema.extend({
  rows: z.array(DataRow),
});
export const DataTableListSchema = z.object({ items: z.array(DataTableSummarySchema) });
export const CreateDataTableSchema = z.object(TableBody);
export const UpdateDataTableSchema = z.object({
  name: TableBody.name.optional(),
  columns: TableBody.columns.optional(),
  rows: TableBody.rows.optional(),
});

export const ImportDataTableSchema = z.object({
  name: TableBody.name,
  /** csv and json are sent as text; xlsx as base64. */
  format: z.enum(['csv', 'xlsx', 'json']),
  content: z
    .string()
    .min(1, 'The file is empty.')
    .max(8_000_000, 'Keep the file under about 5 MB.'),
  /** Excel only: which sheet to read. Defaults to the first one. */
  sheet: z.string().max(100).optional(),
});
export const ImportDataTableResultSchema = DataTableDetailSchema.extend({
  /** Plain-language remarks, for example columns that were renamed so tests can use them. */
  notes: z.array(z.string()),
});

// ---- export ----
export const ExportRequestSchema = z.object({
  /** Which environment's address and variables go into the export. Defaults to the project's default environment. */
  environmentId: z.string().optional(),
  /** "flat" (default) keeps every locator in each step; "pageObjects" writes one class per page in pages/. */
  style: z.enum(['flat', 'pageObjects']).optional(),
});
export const ExportPreviewSchema = z.object({
  files: z.array(z.object({ path: z.string(), content: z.string() })),
  /** Plain-language things to fix or know before running the export, such as variables nobody defined. */
  warnings: z.array(z.string()),
});

// ---- pages and elements (page objects) ----
const UrlPattern = z.string().trim().min(1, 'Enter a web address pattern.').max(300);
export const PageKindSchema = z.enum(['PAGE', 'COMPONENT']);
export const PageSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  kind: PageKindSchema,
  urlPatterns: z.array(z.string()),
  archived: z.boolean(),
  elementCount: z.number().int(),
  updatedAt: Iso,
});
export const PageListSchema = z.object({ items: z.array(PageSummarySchema) });
export const PageListQuerySchema = z.object({
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  q: z.string().max(120).optional(),
});
export const ElementSummarySchema = z.object({
  id: z.string(),
  pageId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  archived: z.boolean(),
  currentVersion: z.number().int(),
  updatedAt: Iso,
});
export const ElementDetailSchema = ElementSummarySchema.extend({ target: TargetSchema });
export const PageDetailSchema = PageSummarySchema.extend({
  elements: z.array(ElementDetailSchema),
});
export const CreatePageSchema = z.object({
  name: Name('page'),
  description: Description.optional(),
  kind: PageKindSchema.optional(),
  urlPatterns: z.array(UrlPattern).max(20).optional(),
});
export const UpdatePageSchema = z.object({
  name: Name('page').optional(),
  description: Description.optional(),
  kind: PageKindSchema.optional(),
  urlPatterns: z.array(UrlPattern).max(20).optional(),
});
export const CreateElementSchema = z.object({
  name: Name('element'),
  description: Description.optional(),
  target: TargetSchema,
});
export const UpdateElementSchema = z.object({
  name: Name('element').optional(),
  description: Description.optional(),
});
export const SaveElementVersionSchema = z.object({
  target: TargetSchema,
  note: z.string().trim().max(300).optional(),
  /** The version you were editing. If someone saved a newer one, the save is refused instead of overwriting it. */
  baseVersion: z.number().int().min(1).optional(),
});
export const ElementVersionWithTargetSchema = TestVersionSchema.extend({ target: TargetSchema });
export const SaveElementVersionResultSchema = z.object({
  /** False when the locators are identical to the current version, so no new version was added. */
  changed: z.boolean(),
  version: TestVersionSchema,
});

/** An element with its page and how many tests and step groups use it, for pickers and "used by". */
export const ElementListItemSchema = ElementDetailSchema.extend({
  pageName: z.string(),
  pageKind: PageKindSchema,
  pageArchived: z.boolean(),
  usedBy: z.number().int(),
});
export const ElementListSchema = z.object({ items: z.array(ElementListItemSchema) });
export const ElementListQuerySchema = z.object({
  archived: z.enum(['exclude', 'include', 'only']).optional(),
});
export const ElementUsageSchema = z.object({
  tests: z.array(z.object({ id: z.string(), name: z.string() })),
  stepGroups: z.array(z.object({ id: z.string(), name: z.string() })),
});

// ---- "Organize my tests": move inline locators onto pages and elements ----
const OrganizeKey = z.string().min(1).max(600);
export const OrganizePlanSchema = z.object({
  pages: z.array(
    z.object({
      key: z.string(),
      existingId: z.string().nullable(),
      name: z.string(),
      urlPattern: z.string().nullable(),
    }),
  ),
  elements: z.array(
    z.object({
      key: z.string(),
      pageKey: z.string(),
      existingId: z.string().nullable(),
      name: z.string(),
      /** Plain-language description of the first locator, e.g. 'button "Sign in"'. */
      found: z.string(),
      locatorCount: z.number(),
      uses: z.number(),
      tests: z.number(),
    }),
  ),
  /** Elements on the same page that look alike but are found differently. Kept separate unless you merge them. */
  nearDuplicates: z.array(
    z.object({ pageKey: z.string(), keys: z.array(z.string()), label: z.string() }),
  ),
  tests: z.array(
    z.object({ testId: z.string(), name: z.string(), version: z.number(), links: z.number() }),
  ),
  summary: z.object({
    targets: z.number(),
    newElements: z.number(),
    reusedElements: z.number(),
    newPages: z.number(),
    reusedPages: z.number(),
    alreadyLinked: z.number(),
  }),
});
export const OrganizeApplySchema = z.object({
  /** Must be true: nothing is changed without this. */
  confirm: z.literal(true, { error: 'Confirm before FlowTest changes your tests.' }),
  /** The test versions the reviewed plan was made from (from the dry run). */
  basis: z
    .array(z.object({ testId: z.string(), version: z.number().int().min(1) }))
    .min(1, 'There is nothing to organize.')
    .max(2000),
  /** New names for planned pages and elements, by key. */
  pageNames: z.record(OrganizeKey, z.string().trim().min(1).max(120)).default({}),
  elementNames: z.record(OrganizeKey, z.string().trim().min(1).max(120)).default({}),
  /** Groups of element keys to treat as one element (the first one is kept; the others' locators become fallbacks). */
  merges: z.array(z.array(OrganizeKey).min(2).max(20)).max(500).default([]),
});
export const OrganizeResultSchema = z.object({
  runId: z.string().nullable(),
  changedTests: z.number(),
  createdPages: z.number(),
  createdElements: z.number(),
  /** Tests someone edited after the dry run: their newer edits were kept in these steps. */
  keptEdits: z.array(z.object({ testId: z.string(), name: z.string(), steps: z.number() })),
  /** Tests left untouched, with the reason. */
  skipped: z.array(z.object({ testId: z.string(), name: z.string(), reason: z.string() })),
});
export const OrganizeRunSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  byName: z.string().nullable(),
  tests: z.number(),
  createdPages: z.number(),
  createdElements: z.number(),
  undoneAt: z.string().nullable(),
});
export const OrganizeRunListSchema = z.object({ items: z.array(OrganizeRunSchema) });

// ---- custom steps and checks ----
export const CustomItemKindSchema = z.enum(CUSTOM_KINDS);
const CodeProblemSchema = z.object({ line: z.number().int().optional(), message: z.string() });
const CustomCode = z
  .string()
  .max(MAX_CUSTOM_CODE, `Use at most ${String(MAX_CUSTOM_CODE)} characters.`);
export const CustomVersionSchema = z.object({
  version: z.number().int(),
  status: z.enum(['DRAFT', 'PUBLISHED']),
  inputs: CustomInputsSchema,
  code: z.string(),
  /** True when "Test this step" passed for exactly this code and these inputs. Publishing needs it. */
  tested: z.boolean(),
  testedAt: Iso.nullable(),
  /** The problem found by the last check or test run. */
  error: z.string().nullable(),
  /** Problems found by checking the code now (syntax, names the sandbox does not offer). */
  problems: z.array(CodeProblemSchema),
  note: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: Iso,
  updatedAt: Iso,
});
export const CustomItemSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  kind: CustomItemKindSchema,
  name: z.string(),
  description: z.string().nullable(),
  archived: z.boolean(),
  /** The newest published version; 0 when nothing is published yet. Only published versions reach the editor. */
  currentVersion: z.number().int(),
  /** The inputs of the newest published version, so the editor can show their fields. */
  inputs: CustomInputsSchema,
  hasDraft: z.boolean(),
  updatedAt: Iso,
});
export const CustomItemDetailSchema = CustomItemSummarySchema.extend({
  versions: z.array(CustomVersionSchema),
});
export const CustomItemListSchema = z.object({ items: z.array(CustomItemSummarySchema) });
export const CustomItemListQuerySchema = z.object({
  kind: CustomItemKindSchema.optional(),
  archived: z.enum(['exclude', 'include', 'only']).optional(),
  q: z.string().max(120).optional(),
});
export const CreateCustomItemSchema = z.object({
  kind: CustomItemKindSchema,
  name: Name('custom step or check'),
  description: Description.optional(),
  /** Left out, the starting template for the kind is used. */
  inputs: CustomInputsSchema.optional(),
  code: CustomCode.optional(),
  /**
   * The proof returned by a good "Test this step" run on exactly this code and these inputs. With it the
   * item is created already added (version 1); nothing is kept on the server before that.
   */
  testProof: z.string().max(200).optional(),
});
export const UpdateCustomItemSchema = z.object({
  name: Name('custom step or check').optional(),
  description: Description.optional(),
});
export const SaveCustomVersionSchema = z.object({
  inputs: CustomInputsSchema,
  code: CustomCode,
  note: z.string().trim().max(300).optional(),
});
export const TryCustomSchema = z.object({
  /** The page to open before the code runs: a full address, or a path that starts from the environment address. */
  url: z
    .string()
    .trim()
    .min(1, 'Enter a page address, for example https://example.com or /login.')
    .max(2000),
  /** Values for the inputs. */
  inputs: z.record(z.string().max(100), z.string().max(2000)).default({}),
  environmentId: z.string().optional(),
});
export const TryCustomResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  logs: z.array(z.string()),
  /** Values the code saved with setVariable(). */
  vars: z.record(z.string(), z.string()),
  durationMs: z.number().int(),
  /** The version after this run: `tested` says whether it can be published now. */
  version: CustomVersionSchema,
});
/** Tests code that is not saved anywhere yet. A good run returns a proof that lets Add create the item. */
export const TryNewCustomSchema = TryCustomSchema.extend({
  kind: CustomItemKindSchema,
  inputs: CustomInputsSchema,
  /** Values for the inputs when running. */
  sample: z.record(z.string().max(100), z.string().max(2000)).default({}),
  code: CustomCode,
});
export const TryNewCustomResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().nullable(),
  logs: z.array(z.string()),
  vars: z.record(z.string(), z.string()),
  durationMs: z.number().int(),
  problems: z.array(CodeProblemSchema),
  /** Present only after a good run; send it with the new item to add it. */
  testProof: z.string().nullable(),
});
export const PublishCustomSchema = z.object({ note: z.string().trim().max(300).optional() });
