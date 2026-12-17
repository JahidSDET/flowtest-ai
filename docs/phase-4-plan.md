# FlowTest AI Phase 4 plan: Page objects

Phases 1 to 3 let a client record, edit, run, heal and export tests. Every step still carries its own copy of how to find its element, so a changed button means fixing many tests, and exported code repeats the same selectors everywhere. Phase 4 turns FlowTest into a page-object framework: pages and their named elements are data, steps point at "Page → element", and a fix made once fixes every test. The rule is unchanged: a new client install gets this by configuration, and a tester never has to write or read code.

Phase 4 has two tasks, in this order. **Task 1: convert FlowTest to a page-object framework** (milestones P4-M1 to P4-M7). **Task 2: push a complete standalone Playwright framework, with a ready CI workflow, to a client's Git repository** (milestones P4-T2-M1 to P4-T2-M4). Task 2 reuses Task 1's page classes but its first milestone does not need them, so the two can overlap.

Phase 4 is done when a tester can record a test and find its steps already grouped by page, reuse an element they recorded last week, rename or fix an element in one place, see which tests it affects, trust self-healing to repair the element rather than one test, export Playwright code with a real class per page, and move all existing tests over without losing or changing any of them.

This is a plan only. No feature code is in this change. Related: ADR 011 (Git push), ADR 012 (proposed, in this change), ADR 006 (test format), ADR 008 (recorder).

## Decisions proposed

| Topic                    | Proposal                                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Words                    | "Page" and "Element" in the app (an element is "a thing on the page": button, field, message). Never "locator" or "page object" in the UI. Steps read "Click Login → Sign in button".                                  |
| Data model               | `Page` (name, URL patterns, kind page or shared component), `PageElement` (name, ranked locators with fallbacks, optional parameters), immutable `ElementVersion`. Archive, never delete. Names unique per page.       |
| Step format              | Test format v3. A step target is either the existing inline locators or a reference `{ elementId, args? }`. Both are valid forever, so no test ever has to be converted. ADR 012.                                      |
| Which version runs       | The worker resolves to the current element version, so "fix once" works. Each step result records the element version and locators used. Not a per-run snapshot of the whole library (open question 1).                |
| Migration                | The 2 → 3 format migration changes no data. Moving existing tests onto elements is a separate "Organize my tests" action: dry run, review, apply as a new test version, one-click undo. Nothing is converted silently. |
| Reuse                    | Same page + same primary locator means same element. Near matches (same role and name, different selector) are shown to a person, never merged silently.                                                               |
| Healing                  | Still works without AI and keeps its three modes. A heal applied to an element updates the element and shows "used by N tests". Suggest-only mode stays the default for shared elements (open question 3).             |
| Step groups              | Kept as they are. A step group can optionally belong to a page; in the page-object export it becomes a method (`loginPage.signIn()`).                                                                                  |
| Export                   | Two styles chosen per project: flat (today, default until M6 ships) and page objects (a `pages/` folder, one class per page, tests call methods and elements). First locator only, as today.                           |
| Playwright isolation     | Unchanged: only `packages/playwright-adapter` imports Playwright. Element resolution lives in `packages/test-format` (pure) so API, worker and exporter share it.                                                      |
| Permissions              | Reuse the existing content permissions: read for all roles, edit for QA engineer and above, restore and archive for Owner and Admin. No new role. Every element change is audited.                                     |
| Feature switch           | Per-project setting `pageObjects` (off by default for existing projects, on for new ones after M3). Off means the project behaves exactly as today.                                                                    |
| Standalone push (Task 2) | The pushed folder becomes a complete framework with no FlowTest dependency, a ready CI workflow at the repo root, per-environment config, and a merge that protects an engineer's edits. See Task 2.                   |
| Deferred                 | Visual element picker over a live page screenshot, cross-project shared libraries, AI-suggested element names, two-way sync with hand-edited TypeScript page classes (same stance as "two-way code sync" in Phase 3).  |

## What changes where

| Area                                                 | Change                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/test-format`                               | `ElementRef` target shape, `CURRENT_SCHEMA_VERSION = 3`, no-op migration `2: def => def`, pure `resolveTarget(step, library)`, `inlineRefs(definition, library)` (down-conversion for old workers and flat export), `describeStep` takes a library for readable sentences. |
| `packages/db`                                        | Additive migration: `Page`, `PageElement`, `ElementVersion`, `Project.pageObjects`, `StepResult.elementVersionId`. No existing column or row is touched.                                                                                                                   |
| `packages/contracts` + API                           | `/pages`, `/pages/:id/elements`, element history, restore, usage ("used by"), bulk "organize" dry run and apply. Registered in `registry.ts`, then `pnpm gen`.                                                                                                             |
| `apps/web`                                           | Pages library section, element picker in the step editor, "Needs attention" grouped by element, organize wizard, page grouping in the recorder review screen.                                                                                                              |
| `packages/recorder-core`, extension, in-app recorder | Emit URL, title and a stable fingerprint with each captured target; on finish, match to existing elements.                                                                                                                                                                 |
| `apps/api` healing service                           | `pinLocator` today creates a new test version per test; it gains an element-level apply path.                                                                                                                                                                              |
| `packages/playwright-adapter`                        | Run: resolve refs before locating. Export: page-object style generator with golden tests. Still the only Playwright importer.                                                                                                                                              |
| `packages/mcp`                                       | New tools (see M7), updated guide so Claude reuses elements.                                                                                                                                                                                                               |

## Task 1: Page-object conversion

### Milestones

Effort is working days for one person at the pace of the earlier phases, including tests and docs. Task 1 is about 38 to 48 days and Task 2 about 12 to 15 days; the phase is roughly 50 to 63 days, 10 to 12 weeks at 20 to 30 hours a week.

### P4-M1: Foundation, format v3, resolver (6 to 8 days)

- ADR 012 accepted. Schema migration, Zod contracts, `resolveTarget` and `inlineRefs` with tests, including "reference to an archived element" and "missing element" cases that fail with a plain message ("The element 'Sign in button' on 'Login' was archived. Restore it or pick another.").
- Format 3 and its no-op migration; API refuses nothing new, older API and worker images keep reading v2 tests and refuse v3 with the existing "newer FlowTest" message.
- Run engine resolves refs (worker loads all elements a test uses in one query, caches per run). Step result records the element version.
- Flat export resolves refs to inline code, so export keeps working before M6.
- Done when: a hand-written v3 test with refs runs and exports identically to its v2 twin.

### P4-M2: Pages and elements library (6 to 8 days)

- API and web: list pages, open a page, add, rename, edit locators and fallbacks (reuse the current locator editor), mark a shared component, archive and restore.
- "Used by" list on every element and page (tests and step groups, latest versions only), plus an "unused elements" filter.
- Element history with diff and restore (same pattern as test versions).
- Search and filter by page, tag-style name search, command palette entries.
- Audit events for every change.

### P4-M3: Editor integration and "Organize my tests" (6 to 8 days)

- Step editor: the target field becomes "Page → element" picker with search; "Add a new element here" creates it without leaving the test. Inline locators still work and show a "Save as element" button.
- Steps show readable sentences with names, and a link to the element.
- **Organize my tests** wizard per project (see migration plan): report, review duplicates, apply, undo.
- Project switch `pageObjects`; on for new projects once this ships.

### P4-M4: Recorder groups by page and reuses elements (5 to 7 days)

- Each captured event carries URL, title and a fingerprint (primary locator, role, accessible name). The extension and the in-app recorder keep their current behaviour; only the data sent grows (batches stay idempotent).
- On finish, the recording becomes a draft where steps are already "Page → element":
  - Page: match the URL against known page patterns; if none, create a page from a normalized path (`/users/123` becomes `/users/:id`, query string and hash dropped) and a readable name from the title or path.
  - Element: same page and same fingerprint reuses; otherwise a new element named from its accessible name or label ("Username", "Sign in button").
  - SPA screens that keep the same URL: the user can split or rename pages in the review screen; a manual "start a new page here" marker is available while recording.
- Review screen: grouped by page, "3 reused, 5 new" summary, rename in place, nothing is saved until the person confirms.
- Done when: re-recording a flow whose pages already exist creates zero duplicate elements.

### P4-M5: Healing updates the element (3 to 4 days)

- A heal in a run is recorded against the element. "Needs attention" lists elements, not steps, with "affects N tests".
- "Use this locator first" updates the element (one new element version) instead of making a new version of each test. Previous behaviour stays for inline targets.
- Project setting from Phase 3 (off, suggest only, heal and continue) now also covers shared elements; "heal and continue" keeps healing within the run only, never writes the element (that already matches today).
- Guard rail: applying a fix to an element used by many tests shows how many, and the next suite run is marked "after element change" to make cause and effect easy to see.

### P4-M6: Page-object export (5 to 6 days)

- Export style option per project: flat or page objects. Output: `pages/<PageName>.ts` with one class per page (elements as readonly locators, step groups as methods, parameterized elements as methods), `tests/*.spec.ts` that construct pages and call them. Shared components are composed into the pages that use them.
- Deterministic names and ordering so exports diff cleanly in Git. The Git push already sends every generated file, so the new `pages/` folder rides along; what is still missing for a truly standalone framework is Task 2.
- Golden-file tests in the adapter and the existing CI export test that compiles and runs the exported project against the sample site.
- Fallback locators stay in the app; the export uses the first locator, as today. Option to emit fallbacks with `.or()` is left for question 6.

### P4-M7: Connector, import/export, docs, training (4 to 5 days)

- MCP tools: `list_pages`, `get_page`, `create_page`, `upsert_element`, `find_elements` (search by words), `get_element_usage`; `create_test` and step tools accept `Page → element` names and reuse them. The tool guide tells Claude to look up existing elements before creating new ones. Read scope for list and get, write scope for the rest, no delete tools.
- Test import and export between installs carries the pages and elements a test uses; on import, match by page name and element name, and show conflicts to resolve (use existing, rename, overwrite) before anything is written.
- OpenAPI import is unaffected (API steps have no targets). Phase 3 plain-language test generation gets the project's element names so locators are reused instead of guessed.
- User guide chapter, admin note on the migration, a training exercise in `docs/EXERCISES.md`, an upgrade note in INSTALL.

## Migration plan: no test is lost or changed

Guarantees:

1. **Nothing is rewritten by the upgrade.** The database migration is additive. The 2 → 3 format migration is a no-op, and `migrateDefinition` still runs on read as today. Existing `TestVersion` rows are never edited (they are immutable by design).
2. **Old tests keep working and keep exporting.** Inline targets are valid in v3 forever. A project with `pageObjects` off behaves exactly as before.
3. **Conversion is opt-in, reviewable and reversible.** "Organize my tests" runs in three steps:
   - Dry run: reads the latest version of every test and step group in the project, groups targets by page (from navigate steps and `assertUrl` steps, falling back to "Unsorted"), and reports "412 targets become 87 elements on 14 pages; 9 near-duplicates need a decision". Nothing is written.
   - Review: the person confirms pages and names and resolves near-duplicates (merge, keep separate). Different locators for the same merged element are kept as fallbacks, so no locator information is thrown away.
   - Apply: writes pages and elements, then a new `TestVersion` per changed test with the note "Organized into pages". Tests that fail validation after conversion are skipped and listed. Step-level `description` and `note` values are kept as a hint on the reference.
4. **Undo.** Restoring the previous test version (existing feature) returns the test exactly as it was. A project-level "Undo organize" restores the previous version of every test that the apply step touched, in one action. The same-run id is stored with the audit event.
5. **Down-conversion exists from day one.** `inlineRefs` turns any v3 test back into plain inline v2 steps, used by flat export, older tooling, and an "Export for another install without pages" option.
6. **Verify before trusting.** After apply, an optional "Check my tests still behave the same" re-runs a chosen suite and compares to the last run before the change (reuses run comparison from Phase 2).
7. **Take a safety copy first.** The wizard offers the existing test export bundle as a download before the dry run ends, and the admin guide says to back up the database as for any upgrade.

Rollout order for a client install: deploy API and worker together (a v2-only worker reads v3 tests with refs as unreadable, so they must match; the existing refusal message covers a mismatch), run the DB migration, turn on `pageObjects` for one pilot project, organize it, run its suite, then do the rest. For staging, redeploy only after the GitHub Actions minutes reset and the batch of pending PRs is merged.

## Task 2: Push a standalone Playwright framework

Goal: an automation engineer at a client (say organization B) clones the repo and runs `npm ci && npx playwright test` with nothing from FlowTest installed, a GitHub Action already runs the tests on every push, and the engineer can keep extending the code by hand without the next push destroying it.

### What exists today (checked in the code on main)

- The export already builds a whole project, not one script: `package.json` (Playwright version pinned), `playwright.config.ts`, `tsconfig.json`, `.env.example` (BASE_URL and secret names), `.gitignore`, `README.md`, `tests/**/*.spec.ts` (one per test, folders from suites), `support/flowtest.ts` helpers and `support/step-groups.ts`. It has no FlowTest dependency.
- The Git tab (ADR 011) pushes that bundle one way into a required sub-folder of the repo, straight to a branch or as a new branch plus pull request, with token or deploy key. It keeps the last few hashes of each file it wrote and asks before replacing a file edited by hand. It never pulls.
- Phase 2 M5 CI templates (GitHub, GitLab, Jenkins) exist only in the web app (`ci-templates.ts`) as text to copy. They call the FlowTest API with a token and wait for a FlowTest run. They do not run Playwright and are not pushed anywhere.

### What is missing

| Gap                                    | Why it matters                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No CI workflow in the pushed files     | Nothing under `.github/workflows` is generated or pushed. The existing templates run FlowTest, not the exported framework, so they are the wrong thing here.                |
| Everything is inside one sub-folder    | GitHub only reads workflows from the repo root, so a workflow cannot be pushed inside the folder. Needs a root-level push target.                                           |
| No page objects                        | The export is flat specs (Task 1, P4-M6).                                                                                                                                   |
| Thin environment and config layout     | One `.env.example`; no per-environment files, typed config, fixtures folder, lint config or Node version file.                                                              |
| All-or-nothing push                    | No choice of suites, tests or pages, and no preview of the file tree or a diff before pushing.                                                                              |
| Overwrite-or-stop on hand edits        | A hand-edited file is either replaced entirely after confirmation or left. Engineer additions and generated code live in the same files, so the next push cannot keep both. |
| Deleted tests and engineer-added files | Needs a defined rule: files the engineer added are never touched; a test deleted in FlowTest is proposed for removal in the pull request, not silently deleted.             |
| Bundle not checked before sending      | CI export tests cover the generator, but the exact bundle is not compiled or listed before it is pushed.                                                                    |

### Milestones

**P4-T2-M1: CI workflow and repo-root files (3 to 4 days).**

- A standalone workflow generator in the adapter: `.github/workflows/playwright.yml` that installs Node from `.nvmrc`, runs `npm ci`, `npx playwright install --with-deps`, `npx playwright test`, uploads the HTML report and traces as artifacts, maps repository secrets to the secret variable names, optional schedule and optional browser matrix and shards. Runs on push, pull request and manual dispatch.
- Push dialog gets "Where should CI files go": repo root (workflow at `.github/workflows`, tests stay in the chosen folder, workflow uses `working-directory`) or none. Root files are written by the same push (still never forced, still branch or pull request).
- Same generator for GitLab CI, Azure Pipelines and Jenkins (one file each), chosen per connection.
- Done when a push to an empty GitHub repo produces a green Actions run on the sample site without any manual edit except adding secrets.

**P4-T2-M2: Config layers and containers (3 to 4 days).**

- `config/environments/<name>.env.example` for each FlowTest environment, `ENV=staging` picks one, typed `config.ts`, `fixtures/` (login and page fixtures built on Task 1's pages), `.nvmrc`, `engines` in `package.json`, ESLint and Prettier config, and an ESLint rule that keeps raw selectors out of tests.
- Optional `Dockerfile` (Playwright base image) and `.devcontainer/devcontainer.json`, so an engineer can run and debug without installing Node or browsers; the CI workflow can use the same image.
- README written for the engineer: how to run, how to add a test, where to put your own code, how a FlowTest push will treat it.

**P4-T2-M3: Choose, preview, verify (2 to 3 days).**

- Pick suites, tests or pages in the push dialog (picking a page includes the tests that use it and the reverse); the selection is saved as the connection default.
- Preview before anything is sent: the file tree, which files are new, changed or unchanged, and a diff against what is in Git.
- Verify the exact bundle first: `tsc --noEmit` and `playwright test --list` in a temporary folder; block the push with a plain message if it fails.

**P4-T2-M4: Regenerate-safe merge (4 to 5 days).**

- Two zones. _Owned_ files carry a header "Generated by FlowTest; changes are merged on the next push" and live in `pages/`, `tests/` and `support/generated/`. _Free_ files are written once and never touched again: `config/overrides.ts`, `fixtures/custom.ts`, anything the engineer adds. Generated code has extension points so engineers extend instead of edit: page classes can be subclassed, and the config imports `config/overrides.ts` if present.
- For owned files, a three-way merge using the last pushed content (base), the file in Git (theirs) and the new export (ours). Clean merges go through; conflicts show in the preview with a choice: keep the engineer's version, use FlowTest's, or open a pull request to review. This needs the last pushed content stored per connection (compressed, a few hundred KB), not only hashes.
- New ADR 013 supersedes the "Playwright script only, replaced on every push" part of ADR 011.
- Done when: push, engineer edits a test and adds a helper, FlowTest changes a step and pushes again, and both changes are in Git with no manual copy.

**Other ideas that fit Task 2** (not scheduled): Bitbucket Pipelines, sharded runs with a merged report job, a pull-request body that lists changed pages and tests in plain words, typed test data files from data tables, API helper files from API steps and OpenAPI imports, and importing an existing client Playwright repo into pages and elements (large and risky, later phase).

## Cross-cutting concerns

- **Performance.** Resolution is one query per run for the elements a test references, cached in the worker for the run. Indexes on `PageElement(pageId, archivedAt)`, `ElementVersion(elementId, version)`, and a usage index (a `StepTargetUsage(elementId, testCaseId)` table maintained on save, or a JSON containment query as a fallback, decided in M2 after measuring). Library lists are paged and searched server-side. Soft limits: 500 pages per project, 200 elements per page, with a clear message. Organize runs as a background job with progress, not in one request.
- **Concurrency.** Element saves use the same conditional update as test versions (stale `baseVersion` gives 409).
- **Security.** Locators can contain text that looks like data; the existing redaction and secret masking apply. Element parameters accept `{{variables}}` but never secret values in names or descriptions. Imports validate with the same Zod schemas.
- **Accessibility and plain language.** Picker works by keyboard, errors say how to fix them, all strings through `t()`.
- **i18n.** Page and element names are user text, not translated.

## Risks

| Risk                                                                    | Mitigation                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One bad element fix breaks many tests at once                           | "Used by N tests" before saving, element history and restore, step results show element version, optional run of affected tests after a change.                                       |
| Duplicates pile up (same button recorded under different names)         | Fingerprint matching in the recorder, near-duplicate review in Organize, "possible duplicates" filter in the library.                                                                 |
| Wrong page detection (SPA screens, URLs with ids, popups)               | Normalized URL patterns, manual split and rename in the review screen, shared components for menus and dialogs. Start simple; improve rules from real recordings.                     |
| Elements that vary per use (a row in a table, a month in a date picker) | Parameterized elements (`row({{name}})`), supported in resolver, editor and export.                                                                                                   |
| iframes and shadow DOM                                                  | Element optional `frame` path in the locator scope, handled by the existing recorder frame support; if recorder cannot capture it, the element stays inline and the step still works. |
| Test no longer reproducible from its version alone                      | Recorded element version in each step result, element history, decision in ADR 012, open question 1 for stricter pinning.                                                             |
| Scope creep into a code editor for page classes                         | Explicitly deferred; the app stays no-code and export is one-way.                                                                                                                     |
| Staging disk and CI minutes                                             | Phase 4 work waits for the Actions reset; milestones are sized to ship as few PRs as practical (M1 and M2 together, M3 and M4 together, M5 to M7 together if reviews allow).          |

## Order and dependencies

M1 first. M2 needs M1. M3 needs M2. M4 needs M1 and M2 and is independent of M3, but M3's Organize logic and the recorder's matching should share one fingerprint and normalization module, so build that in M1. M5 needs M2. M6 needs M1 and benefits from M5 and M3 finished. M7 last.

Task 2 starts after Task 1's M1 (it needs the stable project layout), and P4-T2-M1 (CI workflow and root files) can ship even before page objects exist, which already answers jahid's main question for existing exports. T2-M2 fixtures and T2-M4 merge are best after Task 1's M6 so page classes are part of the owned files from the start. Order: T2-M1, then T2-M2, T2-M3, T2-M4. The earliest useful stopping point is M3: a tester can already use and fix shared elements by hand.

## Open questions for jahid

1. **Pinning.** Should a run use the current element (fix once, my proposal) or should a test version pin the element versions it was saved with (stricter reproducibility, but a fix then needs a new test version again, which defeats the idea)? A middle path: current element by default, with an optional "lock to element versions" switch per suite for audit-sensitive clients.
2. **Names.** Are "Page" and "Element" the right words for your clients, or do you prefer "Screen" and "Item"?
3. **Heal default.** For shared elements, should "heal and continue" stay allowed, or should shared elements be suggest-only so a person always approves a change that affects many tests?
4. **Organize scope.** Convert all tests at once per project, or let a tester convert test by test as they open them? (Plan assumes both, with the wizard as the main path.)
5. **Export default.** Should page-object export become the default for new projects, or stay opt-in until a client asks?
6. **Fallbacks in export.** Emit only the first locator, as now, or chain fallbacks with `.or()` so exported suites also self-repair? It makes exported code harder to read.
7. **Cross-project sharing.** Do you have clients with several projects on one site (for example staging and production apps) that would want one shared page library? The plan keeps libraries per project and defers sharing.
8. **Existing clients.** Is anyone already running the current format in production who needs the upgrade note first, or are all installs still yours?
9. **Push target (Task 2).** Is one repo with the framework in a sub-folder acceptable, or should the standard layout be the repo root? Clients with an existing repo need the sub-folder mode, new automation repos want the root.
10. **Which CI first (Task 2).** GitHub only for launch, or GitHub plus GitLab and Azure from the start?
11. **Engineer edits (Task 2).** May engineers edit generated test files, or is the rule "generated files are regenerated, your own code goes in separate files"? The merge supports both, but the rule is simpler to train.
12. **Timing.** Start after the Actions minutes reset, and in what order relative to the paused backlog (PR 46 dark mode, PR 47 CI trim, locator-stability work)? The plan assumes the locator-stability work lands first because it improves what an element stores.
