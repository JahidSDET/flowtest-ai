# ADR 009: Install, upgrade, backup and key rotation

## Decision

A client install is one folder, `flowtest/`, made by `deploy/release.sh` and run with plain shell scripts and Docker Compose. There is no installer service or agent.

- **Scripts, not a tool.** `install.sh`, `upgrade.sh`, `backup.sh`, `restore.sh` and `rotate-key.sh` share `lib.sh`. They are short, readable by a client's IT staff, and work with only Docker, bash and openssl. Windows runs them inside WSL2.
- **One compose file for every client**, with images pinned by `FLOWTEST_VERSION` in `.env`. It includes the worker (it runs tests and the in-app recorder). Only `caddy` publishes ports. Services get only the variables they use, not the whole `.env`.
- **Upgrade = backup, pull, up, health check, else roll back.** The API image applies Prisma migrations through the `migrate` service on every `up`. Migrations only move forward, so a rollback restores the pre-upgrade backup as well as the old images. Test definitions are migrated when read (`migrateDefinition`), so there is no batch step.
- **Backups** are a gzip `pg_dump` plus a tar of the storage volume, in a folder with a manifest. Backups never contain the encryption key. Retention removes only `flowtest-*` folders. A half-written backup is deleted.
- **Key rotation.** Every encrypted value already stores its key version. `ENCRYPTION_KEY_VERSION` names the current key and `ENCRYPTION_KEY_PREVIOUS` (+ `_VERSION`) lets API and worker read old values during rotation. `rotate-key.sh` backs up, writes both keys to `keys/`, switches `.env`, runs `node dist/cli/rotate-key.js` (every encrypted column in one transaction, stops before writing if any value is unreadable), then removes the previous key from `.env`. New encrypted columns must be added to `apps/api/src/cli/rotate.ts`.
- **Script tests without Docker.** `deploy/install/test/scripts.test.sh` runs the scripts against a fake `docker` that records calls, in CI. A real install on a clean machine is still the release gate.
- **Admin data movement** (bundles) is a JSON file, version 1, built from the database rather than a dump, so it works between versions and never includes secret values.

## Not done

Docker secrets or a vault for install secrets (a later option for enterprise clients), MinIO storage (the `STORAGE_DRIVER` seam exists), automatic off-site backup copies, zero-downtime upgrades.
