# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private reporting instead: open the **Security** tab of this repository and choose **Report a vulnerability**. Include what you found, the steps to reproduce it and the version or commit.

You can expect an answer within 5 working days. We will tell you when a fix ships and, if you like, credit you.

## Supported versions

Fixes go to the latest release and to `main`. Older releases get fixes only for serious problems.

## Running FlowTest safely

- Set `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY` to new random values. `install.sh` does this for you; the values in `.env.example` are placeholders for local trials only.
- Back up the encryption key separately from database backups. Without it, secret test variables cannot be read.
- Keep `BLOCK_PRIVATE_TARGETS` on unless your tests must reach internal systems; then list only those hosts in `TARGET_ALLOW_HOSTS`.
- Treat connector tokens (`ft_...`) like passwords. Revoke them under **Settings, API tokens**.
- Never commit `.env` files or client data.
