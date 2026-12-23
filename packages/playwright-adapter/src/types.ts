import type { CustomInput, CustomKind, Step, Target, TestDefinition } from '@flowtest/test-format';

/** A project variable as the exporter sees it. Secret values are never passed in. */
export interface ExportVariable {
  key: string;
  /** null for secrets: the exported project reads them from the environment instead. */
  value: string | null;
  isSecret: boolean;
}

export interface ExportDataTable {
  name: string;
  columns: string[];
  rows: Record<string, string>[];
  /** The rows' numbers in the whole table, when the test uses only some of them. */
  rowNumbers?: number[];
}

export interface ExportTest {
  id: string;
  name: string;
  description?: string | null;
  /** The saved version being exported, shown in the file header. */
  version: number;
  /** Suite names from the top level down; becomes the folder under tests/. */
  folder?: string[];
  definition: TestDefinition;
  dataTable?: ExportDataTable | null;
}

/** One element of a page, with its current locators. */
export interface ExportPageElement {
  id: string;
  name: string;
  target: Target;
}
/** A page (or shared component) and its elements, for the page-object export style. */
export interface ExportPage {
  id: string;
  name: string;
  elements: ExportPageElement[];
}

export interface ExportStepGroup {
  id: string;
  name: string;
  steps: Step[];
}

/** One published version of a custom step or check, with the code the worker runs in its sandbox. */
export interface ExportCustomItem {
  id: string;
  version: number;
  name: string;
  kind: CustomKind;
  code: string;
  inputs: CustomInput[];
}

export interface ExportInput {
  projectName: string;
  /** The environment's base address, used when BASE_URL is not set. */
  baseUrl: string;
  variables: ExportVariable[];
  tests: ExportTest[];
  /** Every step group the tests use, including groups used by other groups. */
  stepGroups: ExportStepGroup[];
  /** The published custom steps and checks the tests use; written to support/custom-steps.ts. */
  customItems?: ExportCustomItem[];
  /** The attribute `getByTestId` reads. Defaults to data-testid. */
  testIdAttribute?: string;
  /** The project's default phone (a Playwright device name): every exported test then acts as it. */
  phone?: string;
  /**
   * "flat" (default): every step carries its own locator. "pageObjects": one class per page in pages/, and steps
   * that use an element call it (`loginPage.signInButton`). Steps without an element stay inline.
   */
  style?: 'flat' | 'pageObjects';
  /** Pages and their elements; only read in the pageObjects style. */
  pages?: ExportPage[];
  /**
   * The environment's request headers. A "set" rule becomes `extraHTTPHeaders` in playwright.config.ts;
   * a secret one (value null) reads HEADER_<NAME> from .env. "Remove" rules and the "own site only"
   * limit have no Playwright setting and are left out.
   */
  requestHeaders?: { name: string; action: 'set' | 'remove'; value: string | null }[];
  /** The project's environments, each written as config/environments/<name>.env.example. */
  environments?: { name: string; baseUrl: string }[];
  flowtestVersion: string;
}

export interface ExportedFile {
  /** Forward-slash path inside the exported project. */
  path: string;
  content: string;
}

/** Turns FlowTest tests into a runnable project. Playwright is the only adapter in Phase 1. */
export interface ExportAdapter {
  id: string;
  generate(input: ExportInput): ExportedFile[];
}

/** A problem the user can fix, written in plain language. */
export class ExportError extends Error {
  override readonly name = 'ExportError';
}
