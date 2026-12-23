# Staging on a Traefik VPS

1. Merge to `main`. The `Publish images` workflow pushes `flowtest-api`, `flowtest-web` and `flowtest-worker` to GHCR.
2. In GitHub, set all three packages to **Public** (Packages > package settings > Change visibility) so the server can pull without a login.
3. Point `FLOWTEST_HOST` (for example `flowtest.example.com`) at the server with a DNS A record.
4. Deploy `deploy/staging/docker-compose.yml` as a Docker Compose project with these variables:
   `FLOWTEST_HOST`, `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` (generate each with `openssl rand -base64 32`).
5. To update, change `IMAGE_TAG` (a commit sha or `latest`) and run the project's update.
6. After every update, remove the images the update replaced. Each redeploy pulls new `:latest` images and leaves the old ones untagged on disk:

   ```bash
   docker image prune -f
   ```

   If your platform has no step for this, run it over SSH after the update. It only removes images no container uses, so it is safe to run at any time. Run `docker system df` to see how much space images take.

7. Optional: clean up automatically every week. Add this one line to the server's crontab (`crontab -e`) so unused images older than a week are removed on Sundays at 03:00. It removes only unused images, never volumes, and is safe to run repeatedly:

   ```cron
   0 3 * * 0 docker image prune -af --filter "until=168h" >/dev/null 2>&1
   ```

   Remove the line to turn it off. Without cron access, run the same `docker image prune -af --filter "until=168h"` command by hand now and then.

The `flowtest-worker` image has Chromium only, which keeps it small. To also run tests in Firefox, WebKit and Edge, use `flowtest-worker-browsers` with the same tag (make that package Public too) and check the free disk space first. Logs of every service are capped at 3 files of 10 MB.
