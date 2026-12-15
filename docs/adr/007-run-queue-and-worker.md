# ADR 007: Run queue on PostgreSQL, separate worker process

Status: accepted (Phase 2, milestone 1)

## Context

Phase 2 runs tests inside FlowTest. Every install is self-hosted by a client, so each extra service (Redis, a message broker) is another thing to install, secure, back up and explain. Test code must never run inside the API process.

## Decision

- **Queue:** pg-boss on the install's own PostgreSQL (schema `pgboss`). No Redis. The API only enqueues `{ runId }`; everything else the worker reads from the database.
- **Worker:** `apps/worker`, its own container built on the Playwright image. It is the only process that starts a browser. Concurrency is `WORKER_CONCURRENCY` (default 2) per process; more workers can be added by scaling the service.
- **Playwright** stays behind `packages/playwright-adapter`. Its new `run` module executes FlowTest steps directly (same locator ranking, step groups and data-table rows as export), so a run and an exported test behave the same.
- **Secrets** are decrypted only inside the worker and masked in every stored error message.
- **Shared code** (secret encryption, file storage, queue helper) lives in `packages/server-kit` so the API and worker do not import each other.
- **Run states:** QUEUED, RUNNING, PASSED, FAILED, ERROR (FlowTest or the browser failed, not the test), CANCELLED, TIMED_OUT. A run points at the exact TestVersion that ran.
- **Cancel:** a queued run is cancelled in the database and skipped when picked up; a running run sees `cancelRequested` between steps. A run that stays RUNNING past its limit (worker crashed) is marked ERROR by the next worker sweep.
- Failed runs are not retried yet (queue `retryLimit` is 0). Retries, per-step timeouts and dead-letter handling arrive in P2-M3.

## Consequences

- A client install is db, api, web, worker and caddy. Nothing else to run.
- The worker shares the `storage` volume with the API for screenshots, and runs as root inside its container because tests are declarative steps rather than arbitrary code.
- If a hosted version ever needs more throughput than Postgres comfortably gives, the queue helper in `server-kit` is the one place to swap.
