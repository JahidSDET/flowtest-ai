# FlowTest Genius admin guide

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

| Secret                                                                                | Where it is          | Protection                                                                                                           |
| ------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Install secrets (`POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY`)         | `.env` on the server | File readable only by the install user. Never in Git or images.                                                      |
| Passwords of people                                                                   | Database             | One-way hash. Never shown.                                                                                           |
| Secret test variables, environment passwords, alert web addresses and signing secrets | Database             | AES-256-GCM with `ENCRYPTION_KEY`. Masked in the app. Only Admins and Owners can reveal, and each reveal is audited. |
| API tokens, invitation and reset links                                                | Database             | Only a hash is stored.                                                                                               |

**Exported tests never contain secret values.** An exported project reads them from environment variables and ships a `.env.example` with the names.

**Back up the encryption key separately.** A database backup alone cannot reveal secrets, but if the key is lost the secret variables must be entered again. Keep `keys/` (made by `install.sh` and `rotate-key.sh`) in a password manager or vault that is not on this server, and keep every key version for as long as backups made with it exist.

**Rotate the key** after a suspected leak, when someone with access leaves, or on your policy's schedule: `./rotate-key.sh`. Then store the new `keys/` folder.

## Import and export

Admin > Import and export.

- **Export** downloads one JSON file with every active project: environments, variables (names only for secrets), suites, step groups, data tables and tests with their latest steps and tags. Run history, recordings and members are not included.
- **Import** adds the projects in a file to this organization. Nothing existing changes. If a project name is taken, the copy gets "(imported)" added. After importing, enter the secret values again under Environments and variables.

Use it to move a starter kit between installs, to seed a new client, or to keep a copy outside FlowTest Genius.

## Backups, upgrades, restores

- `./backup.sh` runs nightly by default (turn it on later with `./backup.sh --schedule`). It keeps `BACKUP_KEEP_DAYS` days in the folder chosen at install (`BACKUP_DIR`). Admin shows when the last one finished.
- `./upgrade.sh <version>` always makes a backup and rolls back on failure.
- Practice `./restore.sh` on a spare machine before you need it. A restore you have never tried is not a backup.
- Copy `backups/` to a second place (another machine or object storage) so a lost disk does not take the backups with it.

## Mail

Set `SMTP_URL` and `SMTP_FROM` in `.env`, then `docker compose up -d`. Used for run notifications. Invitation and reset links are always available to copy by hand.

## AI help

There is no AI section inside FlowTest Genius. Claude connects from outside through the connector (see "Access for CI and Claude"), so the AI account, its key and its usage stay with the client's own Claude plan. Older installs keep their stored AI settings in the database but nothing reads them.

## Importing API descriptions from an address

Owners and Admins can import an OpenAPI file from a web address. Addresses on a private network (localhost, 10.x, 172.16-31.x, 192.168.x) are refused unless `OPENAPI_ALLOW_PRIVATE_URLS=true` is set in `.env`, so the install cannot be used to probe your network by accident. Anyone with the QA Engineer role or higher can paste or upload a file instead.

## Adding a dashboard widget for one client

A widget is data, not screen code: the dashboard draws any widget that answers as a trend, a table or a single number. To add one, add an entry to `WIDGETS` in `packages/contracts/src/dashboards.ts` and a provider with the same id in `apps/api/src/library/dashboard-widgets.ts` that returns one of those shapes, then run `pnpm gen`. Nothing in the web app changes.

## Run settings

In `.env`: `RETENTION_DAYS` (screenshots, replays, traces and videos are deleted after this many days; 0 keeps them), `WORKER_CONCURRENCY` (runs at the same time per worker). The worker needs about 1 GB of memory per concurrent browser.

**Videos.** Every run is recorded as a small video (at most 960 pixels wide). A failed test always keeps its video, shown in the run report with a button that jumps to the failed step. Passing tests keep theirs only when an Admin or Owner turns on _Keep a video of passing tests too_ in the project's settings (off by default, to save disk). Set `VIDEO_MODE=off` for the worker to record nothing at all. Videos are stored like the other run files and removed after `RETENTION_DAYS`.

**Replays and traces.** A failed browser test also keeps a step-by-step replay (at most about 8 MB, usually around 1 MB) and a Playwright trace. Both are written with secret variables, sign-in headers and cookies replaced by `***`, and a field a secret was typed into is covered in every picture of the page. The replay never holds headers or bodies. With _Keep API response bodies_ off, the trace drops the bodies of the pages' responses too. Videos are not covered, and a secret the site prints back as text on the page stays visible in pictures too, so use test accounts. Taking the pictures adds about 0.04 seconds to each browser step. Set `TRACE_MODE=off` for the worker to keep neither, or `always` to keep them for passing tests too. They are removed after `RETENTION_DAYS`.

## More browsers

Tests run in Chromium. To add Firefox, WebKit (the engine inside Safari) and Edge, install with `--all-browsers`, or on an existing install set this line in `.env` and run `docker compose pull worker && docker compose up -d worker`:

```bash
WORKER_IMAGE=flowtest-worker-browsers
```

The image is bigger, so check the free disk space first (`df -h`). It is for Intel and AMD servers, because Edge has no Linux version for ARM. When the worker starts it checks which browsers work, and people can choose only those; the others are listed as "not installed". To go back, set `WORKER_IMAGE=flowtest-worker` and repeat the command; choose another browser first in projects and schedules that use one of the extra ones.

An offline install needs an image file that was built with `--all-browsers` (`deploy/release.sh`).

When `BLOCK_PRIVATE_TARGETS` is on, the block covers every browser, also for redirects, web sockets and video calls. Video calls then work only through servers the policy allows, and not at all in WebKit.

## Licensing

`LICENSE_KEY` in `.env` is shown as set or not set on the health page. Nothing is enforced; the licensing model is decided per client.

## Access for CI and Claude

Integrations > Claude and Codex integration > API tokens creates tokens for CI jobs and for the Claude connector. A token acts with the role of the person who made it, only for the scopes ticked (run, read, write) and only inside the projects chosen, and can be revoked at any time. It never deletes anything or changes members and settings. Setup for Claude is in `CLAUDE_CONNECTOR.md`.

## Sending tests to Git

Each project has a Git tab (Owners and Admins connect, QA Engineers push). FlowTest Genius pushes the project's Playwright script to one folder of a repository, one way: nothing is read back. A push either goes straight to the branch or to a new branch with a pull request (GitHub opens it for you; elsewhere you get a link). Files in that folder that someone edited by hand are only replaced after a confirmation. History and audit events record every push.

- **Token (https address):** create a token with write access to the repository contents, plus pull requests if you use the pull request option. GitHub: fine-grained token, Contents and Pull requests set to read and write. GitLab: user name `oauth2`. Bitbucket repository token: user name `x-token-auth`.
- **Deploy key (ssh address):** FlowTest Genius makes the key pair; copy the public key from the Git tab into the repository's deploy keys with "Allow write access". The private key is stored encrypted.
- **Behind a firewall:** the API container runs the git commands, so it must reach the Git server. Set `HTTPS_PROXY` / `NO_PROXY` in `.env` if your network needs a proxy, and `GIT_SSL_CAINFO` (a path inside the container) for a company certificate. Set `GIT_ALLOW_HOSTS=git.company.com` to allow only your own Git servers. Git hosts also follow `BLOCK_PRIVATE_TARGETS` and `TARGET_ALLOW_HOSTS`.
- **Keys:** the saved token or private key is covered by `rotate-key`.

## Privacy and terms page

FlowTest Genius serves a plain-language privacy notice and terms at `/legal`, linked from the sign-in page and Settings > About. It describes what the software stores and sends, so it holds for any install. It names the developer of the software and, separately, who runs your install. Set `OPERATOR_NAME` and `OPERATOR_EMAIL` in `.env` (your company and a privacy contact) and restart; no rebuild is needed. If you leave them empty, the page says the organization that runs the install is responsible and asks people to contact it. The text is a draft in plain language, not legal advice: have a qualified person check it before you rely on it with your own clients.
