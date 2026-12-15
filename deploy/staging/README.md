# Staging on a Traefik VPS

1. Merge to `main`. The `Publish images` workflow pushes `flowtest-api`, `flowtest-web` and `flowtest-worker` to GHCR.
2. In GitHub, set all three packages to **Public** (Packages > package settings > Change visibility) so the server can pull without a login.
3. Point `FLOWTEST_HOST` (for example `flowtest.flowgenius.tech`) at the server with a DNS A record.
4. Deploy `deploy/staging/docker-compose.yml` as a Docker Compose project with these variables:
   `FLOWTEST_HOST`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` (generate each with `openssl rand -base64 32`).
5. To update, change `IMAGE_TAG` (a commit sha or `latest`) and run the project's update.
