# ADR 012: Pages and elements as data, referenced by steps

Status: proposed (Phase 4, see `docs/phase-4-plan.md`)

**Context.** Today every step that touches the page carries its own ranked locators (`Target.locators`). Twenty tests that click "Sign in" hold twenty copies of the same locators. When the page changes, self-healing (Phase 3) creates a new version of each test one by one. Exported Playwright code repeats the same selectors in every file.

**Decision.**

1. A project has **Pages** (a screen or a reusable component such as "Top menu"). A page has **Elements**: a plain name, a ranked locator list with fallbacks (the existing `Locator` shape, including `pinned`), and optional parameters for elements that change per use (for example a table row named `{{name}}`).
2. A step's `target` becomes one of two shapes: the existing inline `{ locators }`, or a reference `{ elementId, args? }`. Both stay valid forever, so a test never has to be converted.
3. Test format version 3 only adds the reference shape. The 2 → 3 migration changes no data. Converting a test to use references is a separate, reviewable action that writes a new `TestVersion`; the old version stays and can be restored.
4. Elements and pages are archived, never deleted, and are referenced by id, so renaming never breaks a test. Elements have immutable versions like tests do, with restore.
5. At run time the worker resolves references to the **current** element version. Each `StepResult` records the element version and the locators actually used, so a past run stays explainable even after the element changes.
6. Self-healing, when applied, updates the element (one new element version) instead of one test.
7. The Playwright adapter stays the only importer of Playwright. Export gains a "page objects" style (one class per page) next to the current flat style.

**Consequences.** Fixing one element fixes every test that uses it, which is the point, but a bad fix also breaks every test at once. Mitigations: the editor shows "used by N tests" before saving, element history with one-click restore, and run results that show the element version. A `TestVersion` no longer fully describes behaviour on its own; the page library is part of what a run depends on.

**Rejected.** Snapshotting the whole library into each run (large, and defeats "fix once"); forcing every test onto references (breaks the no-loss rule and the flat export); a separate "page object" code language for users (the app stays no-code).
