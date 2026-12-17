# Phase 4: what is built so far

Plan: `docs/phase-4-plan.md` (draft PR 48). This file records what the implementation PR actually contains, the plan defaults it assumed, and what is next. Update it as milestones land.

## Built

| Plan item                    | State                               | Where                                                                                                                                                                                                                                                                                                             |
| ---------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-M1 data model             | Done                                | `Page`, `PageElement`, `ElementVersion` (migration `20261217200000_page_objects`, additive)                                                                                                                                                                                                                       |
| P4-M1 API                    | Done                                | `/projects/{id}/pages`, `/pages/{id}`, `/pages/{id}/elements`, `/elements/{id}` and its `/versions`, archive, restore. Roles: read for all, `tests.write` to change. Audit events for every change. `apps/api/src/library/pages.service.ts`                                                                       |
| P4-M1 resolver               | Done, with one change from the plan | A step target may carry `elementId` next to its saved copy of the locators. Runs and flat export use the element's current locators (`packages/test-format/src/elements.ts`, worker `execute.ts`, `export.service.ts`). A missing or archived element fails the run with a plain message.                         |
| P4-M2 library UI (first cut) | Partly                              | Project sidebar, **Pages**: list pages, add a page or shared part, add an element with one locator, archive and restore. No "used by", history view or locator fallbacks editor yet.                                                                                                                              |
| Task 2, P4-T2-M1             | Done for GitHub and GitLab          | Git tab: "Tests in your pipeline". The push also writes `.github/workflows/flowtest-playwright.yml` (or `.gitlab-ci.yml`) at the repository root, running the pushed folder with nothing from FlowTest. A file with that name FlowTest did not write is never replaced. Migration `20261217201000_git_ci_target`. |
| Task 3, P4-T3-M2             | Done                                | Remote connector at `/api/v1/mcp` (MCP over HTTP, existing scoped tokens). Claude Code: `claude mcp add --transport http flowtest <address>/api/v1/mcp --header "Authorization: Bearer ft_..."`.                                                                                                                  |

## Deliberate differences from the plan

- **No format version bump.** The plan made a reference `{ elementId }` with no locators under format 3. Instead `elementId` is an optional field on the existing target, next to a saved copy of the locators, and the format stays 2. Reasons: nothing changes for projects that do not use pages, a rollback to an older image still runs every test from the saved copy, and no migration is needed. Cost: an older install that re-saves a test drops the link (the saved locators stay). Revisit when "Organize my tests" lands.
- **Run reports do not yet record the element version** (needs a `StepResult` column; next).
- **The CI workflow uses `npm install`**, not `npm ci`, because the export has no lock file.
- **Remote connector lives under `/api/v1/mcp`**, not `/mcp`, so the existing proxy rule for `/api/*` already routes it.

## Plan defaults assumed for the open questions

1. Runs use the current element (fix once). 2. Words "Page" and "Element". 3. Heal default unchanged for now. 4 to 5. Nothing converted automatically; page-object export stays opt-in (not built yet). 6. First locator only in exports. 7. Libraries per project. 8. All installs are jahid's. 9. Sub-folder push target kept; the CI file goes to the repo root. 10. GitHub and GitLab. 11. Generated files are regenerated; hand edits are asked about as today. 12 to 15. Claude Code and Desktop first; OAuth, tunnels and directory listing not started; 90-day expiry proposed for later. 16. Built on top of PR 49.

## Not built yet

- Task 1: element history screen, healing that updates the element, recorder reuse of elements, run reports recording the element version, MCP tools for pages, the "Organize my tests" wizard with undo (planned for a separate thread).
- Task 2: choosing which suites or pages to push, compile-before-push check, ESLint rule against raw selectors, Azure and Jenkins pipelines.
- Task 3: OAuth sign-in and consent screen (planned for a separate thread), `.mcpb` bundle. Claude on the web and phones needs OAuth.

## What staging needs when this merges

- Five additive migrations run on deploy (`page_objects`, `git_ci_target`, `git_export_style`, `git_merge_base`, `api_token_last_client`), plus PR 49's two. No data is changed.
- The API image now bundles `@flowtest/mcp` and the MCP SDK (images are built by the Publish images workflow).
- The worker and API must be redeployed together so runs resolve elements. Worker tests need a database and are skipped locally; run the e2e journey once after deploy.
