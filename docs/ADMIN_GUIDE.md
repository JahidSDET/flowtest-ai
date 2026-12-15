# FlowTest admin guide

For Owners and Admins. Installing and upgrading are in [INSTALL.md](INSTALL.md); everyday use is in [USER_GUIDE.md](USER_GUIDE.md).

## Roles

| Role            | Can do                                                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Owner**       | Everything. Transfers ownership. At least one Owner always exists.                                                                                                           |
| **Admin**       | Members (except Owners), organization settings and branding, secret values, archive, system health, import and export.                                                       |
| **QA Engineer** | Create and edit projects, tests, step groups, data tables, environments and variables; record; run; export. Cannot archive projects, reveal secret values or manage members. |
| **Viewer**      | Read everything and export. Cannot change anything.                                                                                                                          |

Permissions are checked on the server for every request. Hiding a button is never the control.

## Adding people

Settings > Members > Invite. Choose a role and copy the link to the person. It works once and expires after 7 days. If a mail server is configured the link can also be sent; without one, copy it by hand. You can revoke or resend an invitation, change a role, remove a member (their sessions end immediately), or create a password reset link for someone who is locked out. All of this is in the audit log.

## Branding

Settings > Branding: a logo (a link to a PNG or SVG) and an accent color. Only these two change, and the text on buttons is chosen for contrast; a color that cannot hold readable text is refused.

## System health

Admin > System health shows, with a word as well as a color:

- **Database:** reachable, migrations applied, and whether any are still waiting (run `./upgrade.sh`).
- **File storage:** writable, and free disk space. A warning appears under 10% free.
- **Test worker:** reachable. If not, runs wait in the queue; check `docker compose logs worker`.
- **Encryption key:** key version and how many secrets still use an older key.
- **Email** and **license** status.

The same page shows the run queue: waiting and running runs and the last 24 hours.

## Audit log

Admin > Audit log (also under Settings). Filter by action, person and date. It records sign-ins, member and role changes, invitations, project and test changes, runs, exports, imports, token and setting changes. It never records passwords, tokens or secret values.

## Secrets and keys

| Secret                                                                        | Where it is          | Protection                                                                                                           |
| ----------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Install secrets (`POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`) | `.env` on the server | File readable only by the install user. Never in Git or images.                                                      |
| Passwords of people                                                           | Database             | One-way hash. Never shown.                                                                                           |
| Secret test variables, webhook signing secrets                                | Database             | AES-256-GCM with `ENCRYPTION_KEY`. Masked in the app. Only Admins and Owners can reveal, and each reveal is audited. |
| API tokens, invitation and reset links                                        | Database             | Only a hash is stored.                                                                                               |

**Exported tests never contain secret values.** An exported project reads them from environment variables and ships a `.env.example` with the names.

**Back up the encryption key separately.** A database backup alone cannot reveal secrets, but if the key is lost the secret variables must be entered again. Keep `keys/` (made by `install.sh` and `rotate-key.sh`) in a password manager or vault that is not on this server, and keep every key version for as long as backups made with it exist.

**Rotate the key** after a suspected leak, when someone with access leaves, or on your policy's schedule: `./rotate-key.sh`. Then store the new `keys/` folder.

## Import and export

Admin > Import and export.

- **Export** downloads one JSON file with every active project: environments, variables (names only for secrets), suites, step groups, data tables and tests with their latest steps and tags. Run history, recordings and members are not included.
- **Import** adds the projects in a file to this organization. Nothing existing changes. If a project name is taken, the copy gets "(imported)" added. After importing, enter the secret values again under Environments and variables.

Use it to move a starter kit between installs, to seed a new client, or to keep a copy outside FlowTest.

## Backups, upgrades, restores

- `./backup.sh` nightly (install with `--with-cron`, or add your own schedule). It keeps `BACKUP_KEEP_DAYS` days.
- `./upgrade.sh <version>` always makes a backup and rolls back on failure.
- Practice `./restore.sh` on a spare machine before you need it. A restore you have never tried is not a backup.
- Copy `backups/` to a second place (another machine or object storage) so a lost disk does not take the backups with it.

## Mail

Set `SMTP_URL` and `SMTP_FROM` in `.env`, then `docker compose up -d`. Used for run notifications. Invitation and reset links are always available to copy by hand.

## AI help (optional, off by default)

AI help (arriving in steps through Phase 3) is off until an Owner or Admin turns it on under Settings, then AI. Each project must also allow it in its own settings. It uses your own account with the AI service (Anthropic, or any OpenAI-compatible service such as a local Ollama server), so FlowTest adds no fee and keeps no AI account of its own. The API key is stored encrypted and is moved by `rotate-key.sh` like other secrets. Secrets and passwords are removed before anything is sent, screenshots are never sent unless you allow it, and every call appears in the usage list with a monthly call and token limit. To forbid AI on an install entirely, set `AI_DISABLED=true` in `.env`.

## Importing API descriptions from an address

Owners and Admins can import an OpenAPI file from a web address. Addresses on a private network (localhost, 10.x, 172.16-31.x, 192.168.x) are refused unless `OPENAPI_ALLOW_PRIVATE_URLS=true` is set in `.env`, so the install cannot be used to probe your network by accident. Anyone with the QA Engineer role or higher can paste or upload a file instead.

## Adding a dashboard widget for one client

A widget is data, not screen code: the dashboard draws any widget that answers as a trend, a table or a single number. To add one, add an entry to `WIDGETS` in `packages/contracts/src/dashboards.ts` and a provider with the same id in `apps/api/src/library/dashboard-widgets.ts` that returns one of those shapes, then run `pnpm gen`. Nothing in the web app changes.

## Run settings

In `.env`: `RETENTION_DAYS` (screenshots and traces are deleted after this many days; 0 keeps them), `WORKER_CONCURRENCY` (runs at the same time per worker). The worker needs about 1 GB of memory per concurrent browser.

## Licensing

`LICENSE_KEY` in `.env` is shown as set or not set on the health page. Nothing is enforced; the licensing model is decided per client.

## Access for CI

Settings > API tokens creates tokens for CI jobs; they act with the role of the person who made them and can be revoked at any time.
