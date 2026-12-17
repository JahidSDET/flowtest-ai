import type { Step, TestDefinition } from '@flowtest/test-format';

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

export interface ExportStepGroup {
  id: string;
  name: string;
  steps: Step[];
}

export interface ExportInput {
  projectName: string;
  /** The environment's base address, used when BASE_URL is not set. */
  baseUrl: string;
  variables: ExportVariable[];
  tests: ExportTest[];
  /** Every step group the tests use, including groups used by other groups. */
  stepGroups: ExportStepGroup[];
  /** The attribute `getByTestId` reads. Defaults to data-testid. */
  testIdAttribute?: string;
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
