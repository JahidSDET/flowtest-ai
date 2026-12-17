# FlowTest AI

Self-hostable test automation: record in Chrome, edit visually, export plain Playwright TypeScript. One codebase for every client install; differences come from configuration.

Status: Phase 1 complete (M1 to M6) and Phase 2 (running tests). See `docs/adr` for decisions.

## Quick start (development)

Requirements: Node 22 (`.nvmrc`), pnpm 10 (`corepack enable`), Docker (for PostgreSQL). On Windows use WSL2 or Git Bash.

```bash
cp .env.example .env
docker compose up -d db          # PostgreSQL on localhost:5432
pnpm install
pnpm gen                         # OpenAPI, typed client, Prisma client
pnpm db:migrate && pnpm db:seed
API_ORIGIN=http://localhost:4000 APP_URL=http://localhost:3000 pnpm dev   # web on :3000, API on :4000
```

Open the web app. On a fresh database it sends you to the setup wizard, which creates the first Owner, the organization and a sample project (once). After that, sign in and invite people from **Settings > Members**: the app shows a link to copy, no email needed.

`BETTER_AUTH_SECRET` (16+ characters) and `ENCRYPTION_KEY` (`openssl rand -base64 32`, encrypts secret test variables) are required when `NODE_ENV=production`. `APP_URL` must be the address people open in the browser, because sign-in cookies and origin checks use it. Integration tests need `DATABASE_URL`; without it they are skipped.

## Install for a client

`bash deploy/release.sh 1.0.0` builds the images, the recorder zip and `release/flowtest-install-1.0.0.tar.gz`. On the client's server, `./install.sh --host flowtest.client.com` creates the secrets, starts everything (including the worker) and prints the address. See [docs/INSTALL.md](docs/INSTALL.md), [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md), [docs/USER_GUIDE.md](docs/USER_GUIDE.md) and the training [docs/EXERCISES.md](docs/EXERCISES.md).

## Run the full stack

```bash
cp .env.example .env
docker compose up --build        # open http://localhost:8080
```

Caddy serves everything on one origin: `/api/*` goes to the API, the rest to the web app.

## Record a test (Chrome extension)

The recorder lives in `apps/extension` (Manifest V3). Build it with `pnpm --filter @flowtest/extension build`, then in Chrome open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick `apps/extension/dist`. `pnpm release` also writes `release/flowtest-recorder-<version>.zip` for clients. In the extension, enter the address you use to open FlowTest; it reuses your browser's FlowTest sign-in, so stay signed in. The in-app page **Chrome plugin** (open it from a test's Steps tab) explains the same steps for testers.

Screenshots are stored through a storage driver. Set `STORAGE_PATH` (the Docker bundle mounts a volume at `/data/storage`); `STORAGE_DRIVER=local` is the only driver for now.

## Scripts

| Command                                     | What it does                                                          |
| ------------------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev` / `build`                        | Watch mode / build everything                                         |
| `pnpm lint` / `typecheck` / `test`          | Quality checks (also run by CI)                                       |
| `pnpm gen`                                  | Regenerate `openapi.json`, the API client types and the Prisma client |
| `pnpm db:migrate` / `db:seed` / `db:studio` | Prisma migrations, repeatable seed, Prisma Studio                     |
| `pnpm release`                              | Build versioned Docker images and the recorder zip                    |

## Adding an endpoint

Define the Zod schema and register the path in `packages/contracts/src/registry.ts`, run `pnpm gen`, implement the controller in `apps/api`, and call it through `@flowtest/api-client`.
