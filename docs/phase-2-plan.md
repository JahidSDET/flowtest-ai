# FlowTest AI Phase 2 plan: running tests

Phase 1 (M1 to M5) lets a client record, edit and export tests. Phase 2 runs them inside FlowTest. It follows the same rule as Phase 1: every client install gets new behaviour by configuration, not by code changes.

Phase 2 is done when a tester can click Run on a test or suite, watch it progress live, open a failure with screenshot, log and trace, compare it to the last good run, and receive a report or a CI result, on a self-hosted install with no Redis and no cloud service.

## Decisions

| Topic           | Decision                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Queue           | pg-boss on the existing PostgreSQL. No Redis, so a client install stays at db, api, web, worker, caddy. ADR 007.                                                               |
| Workers         | A separate `apps/worker` process and container. It is the only runtime that executes customer test code. The API never does.                                                   |
| Playwright      | Imported only by `packages/playwright-adapter`, which gains a `run` module next to the existing export module.                                                                 |
| Live progress   | Server-Sent Events from the API, with a polling fallback on the same data. No Socket.IO.                                                                                       |
| Data            | Run, RunResult and StepResult each point at the exact TestVersion that ran. Large files (screenshots, traces, videos, logs) go through the storage driver, never the database. |
| Secrets         | Secret variables are decrypted inside the worker only, passed to the test as process environment, and masked in logs and reports.                                              |
| In-app recorder | A server-side Playwright browser streamed into the app. It reuses the worker image and the adapter, so it ships last (M6).                                                     |
| Deferred        | Job priorities, Grafana-style dashboards, OpenTelemetry, Selenium adapter (unchanged from Phase 1).                                                                            |

## Milestones

### P2-M1: Run engine and one-click runs

- ADR 007 (queue and worker design).
- Schema: Run, RunResult, StepResult (+ migration). Run statuses: QUEUED, RUNNING, PASSED, FAILED, ERROR, CANCELLED, TIMED_OUT.
- pg-boss queue and enqueue API: `POST /tests/:id/runs`, `GET /runs/:id`, `GET /tests/:id/runs`, `POST /runs/:id/cancel`.
- `apps/worker`: pulls jobs, runs one test in an isolated browser context, reports step results, saves a failure screenshot, enforces a run timeout.
- Adapter `run` module that executes FlowTest steps directly with Playwright (same locator ranking, step groups and data-table rows as export).
- Web: Run button on a test, run page with step list, status and screenshot, refreshed by polling.
- Docker Compose `worker` service, CI job that runs the sample test through the worker.

### P2-M2: Live progress, history, logs, traces

- SSE stream for a run with polling fallback.
- Run history per test, project and organization with filters (status, environment, date, who started it).
- Per-step logs, console and network capture, Playwright trace and optional video saved as artifacts; open a trace from the run page.
- Suite runs: Run a suite, parent run with child results.

### P2-M3: Debugging and reliability

- Failure debugging panel: failed step, error in plain language with how to fix it, screenshot before and after, locator that matched, console errors.
- Retries (per run and per step), per-step and per-run timeouts, dead-letter state, idempotency keys on enqueue.
- Run comparison (two runs side by side, first differing step).
- Retention settings for artifacts, worker concurrency setting, basic metrics on the health page.

### P2-M4: Browsers, environments, scheduling

- Choose Chromium, Firefox or WebKit, viewport and headless, per run or as a default per project.
- Choose environment per run, with variable resolution.
- Parallel runs by worker concurrency; schedules (cron) for tests and suites.

### P2-M5: Notifications, CI and reports

- Run notifications: in-app, webhook, optional email through the client SMTP.
- API tokens, a trigger-run endpoint and result badge for CI.
- CI templates for GitHub Actions, GitLab CI and Jenkins.
- Reports: PDF, Excel and CSV export of a run or suite.

### P2-M6: Built-in in-app recorder (built, see ADR 008)

- Worker-hosted Playwright browser streamed to the app (screencast over WebSocket), with click and keyboard forwarding.
- Records into the same Recording and draft-test pipeline as the Chrome extension.
- Session limits and cleanup so idle browsers do not pile up.

## Definition of done per milestone

Same as Phase 1: contracts and `pnpm gen` up to date, tests for new API and worker behaviour, plain-language UI strings through `t()`, a usability check, CI green, staging redeployed.

## Added later

- Capture screenshots switch in the extension recorder, plus a project setting that lets an admin turn recording screenshots off (jahid, after P2-M6).
