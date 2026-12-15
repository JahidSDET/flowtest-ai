# ADR 006: Own test format, immutable versions, encrypted secret variables

Status: accepted (M3)

**Test format.** Tests are stored as JSON in `packages/test-format`, never as Playwright code. A definition is `{ schemaVersion, steps[] }`. Each step has a stable `id`, a `type` (14 types, listed in the package) and ranked locators (test ID, role, label, text, CSS). `migrateDefinition` upgrades any older definition one version at a time through `MIGRATIONS[n]`; the API runs it on every read, and refuses a definition from a newer format with a plain message. To change the format: bump `CURRENT_SCHEMA_VERSION`, add a migration, add a test. Only the Playwright adapter (M5) turns steps into code.

**Versions.** `TestVersion` rows are immutable. Saving adds version N+1; saving identical steps adds nothing. A stale `baseVersion` is refused (409), and the move from N to N+1 is a conditional update, so two simultaneous saves cannot both win. Restoring version K copies its steps into a new version; history is never rewritten.

**Secrets.** Secret variable values are encrypted with AES-256-GCM using `ENCRYPTION_KEY` (32 random bytes, base64) and stored as `v<keyVersion>.<iv>.<tag>.<ciphertext>`. The key version in each value is what a later rotate-key command (M6) uses to re-encrypt. List and detail responses never contain secret values; `POST /variables/:id/reveal` is limited to Owners and Admins and writes an audit event holding the variable name only. Production refuses to start without `ENCRYPTION_KEY`; other environments use a fixed development key. Back the key up separately from database dumps.

**Archiving.** Projects and tests are archived, never deleted. An archived project is read-only. Deleting a suite moves its tests and child suites up one level.

**Variables.** A variable with no environment is shared by the project; one set for an environment overrides it. Names are unique per project and environment (enforced in the service).
