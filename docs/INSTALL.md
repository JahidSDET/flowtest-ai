# Installing and upgrading FlowTest Genius

FlowTest Genius runs as a small group of Docker containers on one server you control. Tests, screenshots and secrets stay on that server. This guide is for whoever sets up the server.

Short on time? [QUICK_INSTALL.md](QUICK_INSTALL.md) has one command that does all of this without the install bundle.

## What you need

- A Linux server (Ubuntu LTS is the tested choice) or a Windows machine with Docker Desktop and WSL2. 2 CPU cores, 4 GB memory and 20 GB disk is enough to start; add memory when several people run tests at the same time.
- Docker Engine with Docker Compose v2, and `openssl`.
- For HTTPS: a host name (for example `flowtest.client.com`) whose DNS record points at the server, and ports 80 and 443 open. Without a host name you can still try FlowTest Genius over HTTP on `localhost`.
- The install bundle `flowtest-install-<version>.tar.gz`. It comes from the consultant who delivers FlowTest Genius, or from `bash deploy/release.sh`.

## Install

```bash
tar -xzf flowtest-install-1.0.0.tar.gz
cd flowtest
./install.sh --host flowtest.client.com
```

The script checks Docker, creates `.env` with new random secrets (readable only by you), downloads the images, starts everything and waits until all services are healthy. Then open the address it prints. The setup wizard asks for the first Owner, the organization name and whether to add the sample project. It only runs once.

Useful options: `--yes` (no questions), `--version 1.0.0`, `--http-port` and `--https-port` (when 80 and 443 are taken), `--backup-dir /srv/flowtest-backups` (where backups go; the install asks, default `backups/`), `--no-cron` (skip the nightly backup, which is on by default at 02:00), `--with-image-cleanup` (see below), `--all-browsers` (also Firefox, WebKit and Edge, see ADMIN_GUIDE.md), `--block-private-targets` or `--allow-private-targets` (the installer asks otherwise; blocking stops tests reaching localhost and private networks, so choose it on a server that people you do not fully trust will use), `--no-start`.

**Today, after installing:**

1. Copy `keys/encryption-key-v1.txt` to a safe place that is not this server, such as a password manager. The database backups cannot be read without it.
2. Run `./backup.sh` once and check that the backup folder has a new folder with three files. Admin then shows when the last backup finished.
3. Open the system health page (Admin in the sidebar) and check that every line says OK.

## What runs

| Service  | What it does                                                                                |
| -------- | ------------------------------------------------------------------------------------------- |
| `caddy`  | The only service open to the network (ports 80 and 443). Handles HTTPS and routes requests. |
| `web`    | The FlowTest Genius web app.                                                                       |
| `api`    | The API. Applies database migrations when it starts.                                        |
| `worker` | Runs tests and the in-app recorder in a real browser. Needs 1 GB of shared memory (set).    |
| `db`     | PostgreSQL 16. Never published outside Docker's private network. Also holds the job queue.  |

Data lives in three Docker volumes: `dbdata` (database), `storage` (screenshots, traces) and `caddydata` (certificates).

## Your own certificate

By default Caddy gets a free certificate for the host name. To use your company's certificate, put the files in `certs/` and add one line to `.env`:

```
CADDY_TLS=tls /certs/fullchain.pem /certs/privkey.pem
```

Then run `docker compose up -d`.

## A server without internet

On a computer with internet, build the release with `bash deploy/release.sh 1.0.0 --offline`. Copy `flowtest-install-1.0.0.tar.gz` and `flowtest-images-1.0.0.tar` to the server, then:

```bash
./install.sh --host flowtest.client.com --offline flowtest-images-1.0.0.tar
```

Upgrades work the same way with `./upgrade.sh 1.1.0 --offline flowtest-images-1.1.0.tar`.

## Upgrade

```bash
./upgrade.sh 1.1.0
```

The script makes a backup, downloads the new version, starts it (the API applies the database migrations), and checks that every service is healthy. If anything fails it goes back to the old version and restores the backup, so a failed upgrade leaves you where you started. The backup it made is named `pre-upgrade-<old version>`.

Test definitions are upgraded to the new format whenever they are read, so there is no separate step for that. Each release's notes name the Playwright version it pins and anything you need to know first.

Before the first upgrade on a new install, do a trial run: restore a backup on a spare machine (see below) and upgrade that.

## Backup and restore

```bash
./backup.sh                       # database + storage into backups/flowtest-<date>/
./restore.sh backups/flowtest-20261215-020000
```

The install schedules `./backup.sh` every night at 02:00 (skip it with `--no-cron`; add or remove it later with `./backup.sh --schedule` and `./backup.sh --unschedule`). It writes to the folder you chose at install time (`BACKUP_DIR` in `.env`, default `backups/`), keeps 14 days (`BACKUP_KEEP_DAYS` in `.env`), and removes only folders it made. Messages go to `backup.log` in that folder. Admin shows when the last backup finished and turns amber if it was more than a day and a half ago, so a stopped schedule is noticed.

`restore.sh` asks you to type `restore`, makes a safety backup of the current state first, replaces the database and the storage folder, and restarts FlowTest Genius.

**The encryption key is not in the backup.** It protects the secret test variables (passwords and tokens), and it lives in `keys/`. Copy `keys/` to a password manager or another machine, and not into the backup folder. If the key is lost, everything else still restores (projects, tests, runs, files, accounts), but every secret variable must be typed in again.

**To restore on a new or clean server:**

1. Install FlowTest Genius there with `./install.sh` (same version as the backup, see `manifest.txt` in the backup folder).
2. Put the saved key in `.env` as `ENCRYPTION_KEY` and its number as `ENCRYPTION_KEY_VERSION`, then `docker compose up -d --force-recreate api worker`.
3. Copy the backup folder over and run `./restore.sh <folder>`.
4. Check: sign in, open a project, and run `./rotate-key.sh --check`. It must say nothing is unreadable.

CI does exactly this on every release candidate (`deploy/install/test/restore-drill.sh`): it backs up a running install, restores into a second empty install with only the saved key, and checks the project, test, stored file, account and a secret variable, and that the secret stays unreadable with a wrong key.

### Old Docker images

Every upgrade leaves the previous images on disk, and on a small server they can fill it over months. `./cleanup-images.sh` removes images that no container uses and that are more than a week old (`docker image prune -af --filter "until=168h"`). It never touches volumes, so the database and storage are safe, and it skips anything a running or stopped container still uses. This is optional:

```bash
./cleanup-images.sh              # clean up once, now
./cleanup-images.sh --schedule   # also every Sunday at 03:00 (same as --with-image-cleanup at install); safe to repeat
./cleanup-images.sh --unschedule # stop the weekly job
```

The weekly job writes to `backups/cleanup-images.log`. Docker is shared by everything on the server, so unused images of other projects older than a week go too.

**Test your restore** before you depend on it: follow the steps above on a spare machine once. A backup you have never restored is a hope, not a backup.

## Rotate the encryption key

```bash
./rotate-key.sh --check    # how many secrets are still on an older key
./rotate-key.sh            # new key, re-encrypt everything, remove the old key from .env
```

The script backs up first, keeps both keys in `keys/`, and goes back to the old key if re-encrypting fails.

## Moving content between installs

Admin > Import and export downloads or loads a bundle of projects, tests, step groups and data tables. Secret values are never included. See the Admin guide.

## Problems

| Symptom                                      | What to do                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install.sh` says Docker is not running      | Start Docker. On Linux add your user to the `docker` group and sign in again.                                                                                          |
| Browser warns about the certificate          | The DNS record must point at this server and ports 80/443 must be reachable from the internet while Caddy requests the certificate. Check `docker compose logs caddy`. |
| Health page says the worker is not reachable | `docker compose ps` and `docker compose logs worker`. Tests wait in the queue until it is back.                                                                        |
| Upgrade failed and rolled back               | Read the messages, then `docker compose logs api`. The previous version is running with your data. Send the log to the person who supports your install.               |
| You lost the encryption key                  | Everything still works except secret variables, which must be entered again. Notification secrets too.                                                                 |
