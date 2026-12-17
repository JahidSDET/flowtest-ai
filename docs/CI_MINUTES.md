# Keeping GitHub Actions minutes low

GitHub's free plan gives about 2,000 private-repo minutes a month. Measured on 2026-12-17, one full CI run billed
about 33 minutes (check 6, export-run 1, run-engine 3, docker 8, install-bundle 11, install-scripts 1, e2e 3) and a
merge to main also ran Publish images for about 9 more. A pull request run plus its merge run was about 75 minutes.

## How CI behaves now

| Situation                         | What runs                                                            |
| --------------------------------- | -------------------------------------------------------------------- |
| Draft pull request                | nothing                                                              |
| Docs-only or workflow-only change | nothing heavy (the quick `check` job only if code or ci.yml changed) |
| Ready pull request                | `check` only (lint, types, unit tests, build)                        |
| Pull request labelled `full-ci`   | plus the heavy jobs whose files changed                              |
| Merge to main, or "Run workflow"  | the heavy jobs whose files changed, once                             |
| New push to the same pull request | the older run is cancelled                                           |

Heavy jobs and their paths: run-engine (worker, adapter, test-format, db, contracts), e2e (web, api, worker, packages),
install-scripts (`deploy/install`), docker and install-bundle (apps, packages, `deploy`, compose).

## Working tactfully

1. Work in a draft pull request and push as often as you like: nothing runs.
2. Run `scripts/check-local.sh` before marking it ready. It is the `check` job on your machine.
3. Mark ready once. Add the `full-ci` label only for risky changes (database, auth, install scripts, Dockerfiles);
   otherwise the merge to main runs the heavy jobs once.
4. Batch several changes into one pull request.

## Could run locally instead of in CI

- `check`: `scripts/check-local.sh` (already provided).
- `install-scripts`: `scripts/check-local.sh --full`.
- `export-run` and `run-engine`: `pnpm --filter @flowtest/playwright-adapter export-run` and the worker tests, needs a local Chromium.
- `e2e`: `pnpm build && pnpm test:e2e`, needs Chromium and Postgres.
- `docker` and `install-bundle`: need Docker; run `docker compose up --build` and the steps in the install-bundle job. Best kept in CI before a release.

## Other things that spend minutes

Check Settings > Actions on the repository and Settings > Billing > Usage for what else is using Actions
(Renovate runs on its own servers and costs none; Dependabot and other apps only cost minutes if they have workflows
in `.github/workflows`, and this repo has only `ci.yml` and `publish-images.yml`).
