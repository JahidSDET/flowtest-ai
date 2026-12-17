# Making the repository public: checklist

Scan result (2026-12-17): no real secrets in any commit, branch or open pull request. Nothing has to be rotated. The only credential-like values are fake test strings and the `.env.example` placeholders, which `install.sh` replaces with random values.

## Before you flip

1. Merge this pull request (and any open ones you want public) so `main` carries the license and README.
2. Optional hygiene, since the staging server is public once its address is known: sign in to staging and confirm the admin password is strong and not reused. Staging `.env` values were never committed, so rotating them is not required. If you want to anyway, on the VPS edit `.env` (`BETTER_AUTH_SECRET` is safe to change; everyone signs in again) and run `docker compose up -d`. Do not change `ENCRYPTION_KEY` without re-entering secret variables.
3. Check that no personal data sits in the GitHub profile fields the repo links to.

## Flip the visibility (GitHub web)

1. **Settings, General, Danger Zone, Change visibility, Make public.**
2. **Settings, Code security:** turn on Private vulnerability reporting, Dependabot alerts and secret scanning with push protection.
3. **Settings, Actions, General:** set "Fork pull request workflows from outside collaborators" to "Require approval for all outside collaborators". Leave "Send write tokens to workflows from pull requests" off. Workflows use only `GITHUB_TOKEN`, and image publishing runs only on pushes to `main`.
4. **Settings, Branches:** protect `main` (require a pull request and the CI checks, block force pushes).
5. **Packages (ghcr.io, `flowtest-api`, `flowtest-web`, `flowtest-worker`):** a package keeps its own visibility. Open each one, **Package settings, Change visibility, Public** so client servers can pull without a login. Keep it private if you want only clients with a token to pull.
6. Confirm Actions minutes: public repositories get free standard runners.

## After

Open the repository in a private window and check the README, license badge and that Issues and Security tabs look right. Delete old branches you do not want shown.
