# Quick install

Put FlowTest QA on your own computer or server with one command. It downloads ready-made images, creates new secret keys and starts everything. About five minutes.

## What you need

- A Linux server, or a Windows or Mac computer with Docker Desktop installed and running. On a new Ubuntu server, install Docker first: `curl -fsSL https://get.docker.com | sh`, then `sudo usermod -aG docker $USER` and sign in again.
- About 4 GB of memory and 20 GB of free disk space.
- For a real web address: a domain name that points at the server, with ports 80 and 443 open.

## Try it on this computer

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash
```

It asks for the address people will use. Press Enter to use `localhost`. FlowTest QA is then at http://localhost. On Windows, see the [step-by-step Windows guide](WINDOWS_INSTALL.md).

## Install on a server with a domain name

First point the domain's DNS record at the server and open ports 80 and 443. FlowTest QA asks for its free HTTPS certificate while it starts, and that fails if the domain does not reach the server yet.

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash -s -- --host flowtest.example.com
```

Use your own address. FlowTest QA gets a free HTTPS certificate by itself.

Other options: `--dir FOLDER` (default `~/flowtest`), `--version 1.2.0` (default `latest`), `--http-port`, `--https-port`, `--backup-dir FOLDER` (where backups go), `--no-cron` (no nightly backup; it is on by default), `--with-image-cleanup`, `--all-browsers` (also Firefox, WebKit and Edge; a bigger download), `--block-private-targets` (stop tests reaching localhost and private networks; off by default here).

## Check that it works

1. Open the address the command prints. You should see the FlowTest QA setup page.
2. Create the first account. It becomes the Owner. Say yes to the sample project.
3. Open **Admin** and look at the system health. Every line should say OK.
4. Run `docker compose ps` in the install folder. Every service should say `running` or `healthy`.

## Settings you may want to change

They live in the `.env` file in the install folder. After a change run `docker compose up -d`.

| Setting                   | What it is                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`                 | The address people type in the browser. The install command sets it.                                                   |
| `SMTP_URL`                | Your mail server (optional), so FlowTest QA can email alerts and invitations. Without it, invitations are links you copy. |
| `HTTP_PORT`, `HTTPS_PORT` | Change them when ports 80 or 443 are taken.                                                                            |

Also copy `keys/encryption-key-v1.txt` somewhere safe that is not this server. Backups cannot be read without it.

## Update later

```bash
cd ~/flowtest && ./backup.sh && docker compose pull && docker compose up -d
```

To stay on a fixed release, install with `--version 1.2.0` and use `./upgrade.sh 1.3.0` to move (it also rolls back if the new version fails).

## The images

Four images are published to GitHub's registry by the `Publish images` workflow: `ghcr.io/jahidsdet/flowtest-api`, `flowtest-web`, `flowtest-worker` and `flowtest-worker-browsers`. Every push to `main` is tagged `latest` and with the full commit id. A version tag such as `v1.2.0` is also tagged `1.2.0` and `1.2`. The worker image holds the test browser (Chromium). An install uses either that one or `flowtest-worker-browsers`, which adds Firefox, WebKit and Edge and is the largest.

More detail (own certificate, no internet, backup and restore, key rotation): [INSTALL.md](INSTALL.md).
