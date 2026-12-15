# FlowTest AI Phase 3 plan: AI, self-healing and API testing

Phases 1 and 2 let a client record, edit, export and run browser tests. Phase 3 adds the "Later" list from the Phase 1 plan: AI help, self-healing locators, an API testing workspace, OpenAPI import and customizable dashboards. The rule is unchanged: every client install gets new behaviour by configuration, not by code changes.

Phase 3 is done when a tester can describe a test in plain words and review the generated steps, see why a run failed with a suggested fix, trust locators to survive small page changes, build and run API checks next to browser tests, import an OpenAPI file to start from, and arrange a dashboard that suits their team. All of it works on a self-hosted install, and everything that talks to an AI provider is off until an admin turns it on.

## Decisions

| Topic            | Decision                                                                                                                                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI is opt-in     | Off by default. Two switches must both be on: the install (admin, with a provider and key) and the project (Owner or Admin). Nothing leaves the install otherwise. ADR 009.                                                                                     |
| Who pays         | The client brings its own provider account and key (bring your own key). FlowTest never proxies AI calls and adds no fee. A monthly call and token cap per install keeps surprises small.                                                                        |
| Providers        | One small `AiProvider` interface in `packages/ai`. Built in: Anthropic (default) and any OpenAI-compatible endpoint, which also covers local models (Ollama, vLLM, LM Studio) for clients that cannot send data out. Other providers are added as adapters.    |
| Data sent        | Only what the feature needs, after redaction: secret and variable values are replaced by `{{names}}`, passwords and tokens are masked, screenshots are never sent unless the admin enables it. "Show what will be sent" is available on every AI action.      |
| Human review     | AI output is a suggestion. Generated tests land as drafts, suggested fixes are shown as a diff; nothing is saved or run until a person accepts it. Every AI result is validated against the test-format schema before it is shown.                                |
| Audit            | Every AI call is logged (who, project, purpose, provider, model, token counts, status). Prompt and answer text are not stored unless an admin turns on "keep AI history".                                                                                        |
| Self-healing     | Works without AI. Uses the ranked locators the recorder already saves. AI may only suggest a new locator, never apply it silently.                                                                                                                               |
| API testing      | New step types in the same test format (schema version 2, with migration) so one test can mix browser and API steps. They run in the worker, with the same environments, variables and secrets. API-only tests are tests with no browser step and open no browser. |
| Plugins          | New step types follow the existing plugin-ready structure in `packages/test-format` and the adapter.                                                                                                                                                              |
| Deferred         | Fine-tuned models, vision-based testing, SSO, mobile and desktop testing, two-way code sync, billing (unchanged from the Phase 1 "Later" list).                                                                                                                  |

## Milestones

### P3-M1: AI foundation (no provider needed yet)

- ADR 009 (AI opt-in, providers, data handling).
- `packages/ai`: provider interface, Anthropic adapter, OpenAI-compatible adapter, a fake provider for tests, structured-output helper that validates against a Zod schema and retries once on invalid output.
- Redaction helper: replaces secret values, variable values, tokens and passwords before anything is sent.
- Schema: install AI settings (provider, base URL, model, encrypted key, monthly cap, keep-history flag), project switch `aiEnabled`, `AiCall` log.
- API: `GET/PUT /settings/ai`, `POST /settings/ai/test` (connection check), `GET /settings/ai/usage`, project switch; all audited. The key is never returned.
- Web: Settings → AI page (off by default, plain-language explanation of what is sent, test connection, usage this month); per-project switch.

### P3-M2: Self-healing locators (works without AI)

- When the best locator fails or matches zero or several elements, the runner tries the next ranked locators and finishes the step if one matches exactly one element.
- Each heal is recorded on the step result: which locator failed, which one worked.
- A run shows "healed" steps in the debug panel; a test shows a "Needs attention" list of healed locators with one-click "Use this locator first" (creates a new test version).
- Project setting: self-healing off, suggest only, or heal and continue (default: heal and continue, always reported).
- Exports are unchanged: they keep using the first locator.

### P3-M3: Tests from plain language

- "Describe your test" box: a goal in plain words plus an optional start address and optional data to use.
- The assistant returns steps in the test format; each step is validated, unknown or unsafe ones are dropped with an explanation.
- Optional page look: the worker opens the start page, collects a trimmed, redacted list of visible controls and gives it to the model so locators are real instead of guessed.
- Result opens as a draft test with an "AI generated, please review" banner; the user edits and saves as usual.
- Rewrite a step in words ("make this wait for the spinner to go away") with a before and after diff.

### P3-M4: Failure analysis and assistant

- "Explain this failure" on the run debug panel: likely cause, what to try, in plain language, using the failed step, error, console errors and page address (screenshots only if enabled).
- Suggested fix as a diff against the test (new locator, added wait, changed expected text) with "Apply as new version" after review.
- Group similar failures across a suite run ("12 failures, 3 likely causes").
- Small assistant panel that answers questions about the current test or run, limited to data the user can already see.

### P3-M5: API testing workspace

- Test format v2: `apiRequest` (method, URL, headers, query, body, auth) and `apiAssert` (status, header, JSON path, response time) steps, response values saved into variables for later steps.
- Worker runs API steps with Node fetch, no browser opened for API-only tests; secrets masked in logs and results; request and response kept as step artifacts with size limits.
- Web: API request editor (method, URL, headers, body, auth), "Send" for a quick try, assertion builder, response viewer; mixes with browser steps in the same editor.
- Environments supply base URLs and auth variables; data tables work as for browser tests.
- Adapter export writes API steps as Playwright `request` calls.

### P3-M6: OpenAPI and Swagger import

- Import OpenAPI 3.x and Swagger 2 from a file or URL (URL fetch is admin-gated and blocks private addresses unless allowed in config).
- Preview endpoints, choose which to import; creates a suite with one starter test per operation: request with example data, status and schema-shape assertions.
- Re-import shows what changed (new, removed, changed operations) instead of overwriting edited tests.
- With AI on: suggest extra checks and realistic example data per operation, always as review-first suggestions.

### P3-M7: Customizable dashboards

- Widget registry in `packages/ui` with built-in widgets: pass rate trend, recent runs, flaky tests, slowest tests, healed locators, failures by cause, API response times, schedule status, AI usage.
- Per-user dashboard layout (add, remove, move, resize), org-wide default set by Owner or Admin, saved in the database.
- Widget data comes from one dashboard API with filters (project, environment, date range); widgets are plain configuration, so a client-specific widget is a plugin file and not a code change.
- Includes the Phase 1 M6 dashboard if that is still unbuilt when this milestone starts.

## Order and dependencies

M1 first (every AI feature needs it). M2 is independent of AI and can ship even if a client never turns AI on. M3 and M4 need M1. M5 stands alone and M6 needs M5. M7 goes last because it reads data every earlier milestone produces.

## Definition of done per milestone

Same as Phases 1 and 2: contracts and `pnpm gen` up to date, tests for new API and worker behaviour, plain-language UI strings through `t()`, a usability check, CI green, staging redeployed. For AI milestones also: works with the fake provider in CI, nothing is sent when AI is off (tested), and redaction is covered by tests.

## Open questions for jahid

1. **Default provider.** Recommended: Anthropic as the default, plus the OpenAI-compatible adapter for local models. Say if a specific client needs another one first.
2. **Who pays.** Recommended: each client uses its own key. If you ever want to resell AI usage, that needs a billing milestone and is not planned here.
3. **Browser plus API in one test.** Recommended: yes (test format v2). The alternative is a separate API test type, which is simpler but cannot mix.
4. **Screenshots to the AI.** Recommended: off by default, an admin switch per install.
