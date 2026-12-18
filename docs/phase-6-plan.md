# Phase 6 plan: make Claude the easy way to create UI tests

Goal: any manual or automation tester connects Claude, describes a test in plain words, and gets a working UI test in FlowTest. Everywhere we compare with WrightTest, we want to be at least as simple and clearly better on quality.

Status: plan only. Nothing here is built until jahid approves. No renaming in this phase (handled separately).

## How the work is grouped

Three PRs, to save GitHub Actions minutes (batch, few CI runs). Each PR is reviewable on its own.

### PR A: "Claude is the easy path" (items 1, 2, 3)

| #   | Task                                                                                                                                                                   | Size | Notes                                                                                                                                                                                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "Create tests with Claude" card on the dashboard and on every empty project: connector URL with copy button, a starter prompt, a 3-step "how it works"                 | S    | Reuses `connect-claude.tsx` and `docs/CLAUDE_CONNECTOR.md`. Plain language, all strings via `t()`.                                                                                                                                                                                                                     |
| 2   | Claude can see the live page: new connector tools `open_page`, `read_page` (text + accessible roles + suggested locators), `click`, `type`, `screenshot`, `close_page` | L    | Needs a short-lived browser session in the worker, a new worker route, MCP tool entries in `packages/mcp/src/tools.ts`, session timeout and per-token limits. Block private network addresses unless the install allows them (same rule as OpenAPI URL import). Biggest quality gain: Claude stops guessing selectors. |
| 3   | "Created by Claude" badge on tests, plus a "Review needed" state until a person opens and approves it                                                                  | S    | New `TestCase.createdVia` field (migration), set when a token or OAuth client creates a test. Badge in lists and editor.                                                                                                                                                                                               |

### PR B: simpler everyday use (items 4 to 10)

| #   | Task                                                                                                                                      | Size | Notes                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 4   | 4-item menu: Dashboard, Tests, Runs, Settings. Suites, groups, pages, data tables, reports, schedules move under Tests (tabs) or Settings | M    | Rework `nav.ts`, the sidebar and project layout. Old URLs keep working (redirects). Menu stays config-driven.                              |
| 5   | Getting started card and a demo test (idempotent seed per org, runs against a public site)                                                | S    | Card disappears once the first run passes or the user dismisses it.                                                                        |
| 6   | Dashboard "Needs attention": failing tests with the error, Rerun and Edit buttons                                                         | M    | New dashboard widget via `WIDGETS` in `packages/contracts/src/dashboards.ts` plus provider in `apps/api/src/library/dashboard-widgets.ts`. |
| 7   | Health in the project list: passing, failing or flaky, plus pass rate (last 20 runs)                                                      | S    | One aggregate query, no new tables.                                                                                                        |
| 8   | Better failed-run page: "Failed at step 8", locators tried, screenshot per step, trace viewer link, Rerun and Edit                        | M    | Data mostly exists (healed locators, artifacts, trace). Mainly UI.                                                                         |
| 9   | "No checks" warning in the editor when a test only clicks and never verifies                                                              | S    | Pure client check on the step list. Also returned by the `validate_test` tool so Claude fixes it before saving.                            |
| 10  | Big Run button on each test row                                                                                                           | S    | UI only.                                                                                                                                   |
| 14  | Small colorful logo before "FlowTest" in the header and sidebar title, plus a matching favicon (added at jahid's request)                 | S    | One SVG in `apps/web/public`, shared by the header, sidebar and `icon`. Brand colours come from `packages/ui` tokens.                      |

### PR C: light API testing, with more checks than WrightTest (item 11)

| #   | Task                                                                                                                                              | Size | Notes                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 11a | Un-hide the HTTP request step and the Check the response step inside normal UI tests                                                              | S    | Steps and runner exist (Phase 3 and 5). Today `step-editor.tsx` hides them when `NEXT_PUBLIC_API_TESTING` is off. Split the flag: step types visible always, API projects and workspace stay behind the flag. |
| 11b | Save a value (for example a token) for later browser steps                                                                                        | S    | `setVariable` exists. Add a friendly "Save from response" button in the step, and surface it in the variable picker.                                                                                          |
| 11c | Keep the stronger checks visible in the simple step: JSON Schema, regex, one-of status, not-equals, greater-than, array length, wildcard JSONPath | S    | Built in Phase 5. Only the plain-language labels and the "Add check" UI need to fit the light step.                                                                                                           |
| 11d | Tell Claude about it: update `get_test_format_guide` so Claude uses API steps for setup and teardown (log in by API, then check the UI)           | S    | Faster, less flaky tests.                                                                                                                                                                                     |

### Later (optional, only after A to C)

| #   | Task                                                                                   | Size |
| --- | -------------------------------------------------------------------------------------- | ---- |
| 12  | Slack and Telegram alerts with a "Send test" button                                    | M    |
| 13  | SQL steps to check a database (read-only, allow-listed connections, secrets encrypted) | L    |

## Order and rough effort

1. PR A first. Task 2 is the heart of the plan and the riskiest, so start there inside the PR. About 4 to 6 working days.
2. PR B next. About 3 to 4 days.
3. PR C last. About 1 to 2 days.
4. Staging redeploy once after PR B, once after PR C (one prune each, as before).

Migrations: `test_created_via` (A), a demo-seed marker if needed (B). Nothing destructive.

## Why this beats WrightTest

- Claude connects by pasting one URL and signing in (web, desktop, phone). No local config.
- Claude sees the real page before writing steps, with locators suggested from what exists.
- Scoped, revocable access; reuse (groups, page objects, data tables); Git push; roles.
- Light API steps plus deeper validation (schema, regex, contract checks).
- Simpler: four menu items.

## Open questions for jahid

1. Item 2: may Claude interact with pages (click, type) or only look (open, read, screenshot) in the first release? Recommendation: look first, interact in the same PR only if the session design stays simple.
2. Item 2: allow Claude to open public sites only, or also staging sites behind a login (using the project environment's saved login)? Recommendation: public plus environment base URL, no stored logins in v1.
3. Item 3: should a "Review needed" test be blocked from scheduled runs until approved? Recommendation: no, just badge it.
4. Item 4: are Reports and Schedules under Tests, or under Settings? Recommendation: Reports under Runs, Schedules under Settings.
5. Item 5: which public site should the demo test use? Recommendation: the OrangeHRM demo already allow-listed for staging.
6. Item 11: should API projects (the separate workspace) stay hidden until after Phase 6? Recommendation: yes.
7. Order: ship PR A before B even though B is easier? Recommendation: yes, A is the selling point.
8. Items 12 and 13: keep as "later"?

## Out of scope

Renaming the product, mobile testing, new AI features inside the app (AI stays in Claude), pricing.
