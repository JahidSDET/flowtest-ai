# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private reporting instead: open the **Security** tab of this repository and choose **Report a vulnerability**. Include what you found, the steps to reproduce it and the version or commit.

You can expect an answer within 5 working days. We will tell you when a fix ships and, if you like, credit you.

## Supported versions

Fixes go to the latest release and to `main`. Older releases get fixes only for serious problems.

## Running FlowTest Genius safely

- Set `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY` to new random values. `install.sh` does this for you; the values in `.env.example` are placeholders for local trials only.
- Back up the encryption key separately from database backups. Without it, secret test variables cannot be read.
- Keep `BLOCK_PRIVATE_TARGETS` on unless your tests must reach internal systems; then list only those hosts in `TARGET_ALLOW_HOSTS`.
- Treat connector tokens (`ft_...`) like passwords. Revoke them under **Settings, API tokens**.
- Never commit `.env` files or client data.

## How FlowTest Genius is hardened

- **Packages:** every pull request, every push to main and a weekly schedule run `pnpm audit`, CodeQL and a secret scan (`.github/workflows/security.yml`). Renovate opens weekly update pull requests.
- **No root:** the API, worker (and the browsers it starts) and web containers run as the unprivileged `node` user. The API and worker start as root for one moment to make the storage volume writable (older installs left root-owned files), then give it up. They also drop all Linux capabilities, cannot gain new ones, and have memory and process limits (`WORKER_MEMORY`, `API_MEMORY`, `WEB_MEMORY` in `.env`).
- **Browser headers:** the web app sends a Content-Security-Policy, X-Frame-Options, nosniff, a referrer policy and a permissions policy on every page, whichever proxy sits in front. The install bundle's Caddy adds HSTS.
- **Test targets:** set `BLOCK_PRIVATE_TARGETS=true` to stop tests and API steps reaching localhost and private networks. Cloud metadata addresses are always blocked.
