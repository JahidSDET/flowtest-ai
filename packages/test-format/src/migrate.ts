import { CURRENT_SCHEMA_VERSION, TestDefinitionSchema, type TestDefinition } from './schema.js';

type Raw = { schemaVersion: number } & Record<string, unknown>;

/**
 * One function per version step: MIGRATIONS[n] upgrades a definition from version n to n + 1.
 * Never edit a released migration; add a new one and bump CURRENT_SCHEMA_VERSION.
 */
export const MIGRATIONS: Record<number, (def: Raw) => Raw> = {
  /** Version 2 added the API request and API check steps; existing steps are unchanged. */
  1: (def) => def,
  /** Version 3 added more API checks (not equals, regex, array length, one of, JSON Schema) and the step that calls an API test. */
  2: (def) => def,
  /** Version 4 added the If, Otherwise, Repeat and End steps. */
  3: (def) => def,
  /** Version 5 added custom steps and checks (the Custom step type). */
  4: (def) => def,
};

/** Upgrades a stored definition to the current format. Throws a plain-language error if it cannot. */
export function migrateDefinition(input: unknown): TestDefinition {
  if (
    typeof input !== 'object' ||
    input === null ||
    typeof (input as Raw).schemaVersion !== 'number'
  ) {
    throw new Error('This test has no format version, so FlowTest cannot read it.');
  }
  let def = input as Raw;
  if (def.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `This test was saved by a newer FlowTest (format ${def.schemaVersion}). Upgrade this install to open it.`,
    );
  }
  while (def.schemaVersion < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[def.schemaVersion];
    if (!step) throw new Error(`No upgrade path from test format ${def.schemaVersion}.`);
    def = { ...step(def), schemaVersion: def.schemaVersion + 1 };
  }
  return TestDefinitionSchema.parse(def);
}
