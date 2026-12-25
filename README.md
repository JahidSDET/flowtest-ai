# FlowTest Genius AI

Self-hostable test automation for web apps. Record a test in Chrome, edit it as plain-language steps, run it on your own server and export it as plain Playwright TypeScript. Tests, screenshots and secrets stay on a server you control.

One codebase serves every install. Differences between installs (branding, email, storage, license key) come from configuration, never from forks.

## What it does

- **Record and edit.** A Chrome extension records clicks and typing. The web app shows them as readable steps you can reorder, group and reuse. Each save is a new version, so nothing is lost.
- **Run.** A worker runs tests in real browsers and keeps results, screenshots, logs and Playwright traces. Suites, environments and secret variables (stored encrypted) are built in.
- **Export.** Any test exports as ordinary Playwright TypeScript, so you are never locked in.
- **Work with Claude.** Claude Code or Claude Desktop can list projects, write tests, run them and read results through a small connector. See [docs/CLAUDE_CONNECTOR.md](docs/CLAUDE_CONNECTOR.md).
- **Run it for a team.** Organizations, projects and four roles (Owner, Admin, QA engineer, Viewer), invite links that need no email server, and an admin area with a system health page.

## Architecture

| Part      | Where                | Role                                                                     |
| --------- | -------------------- | ------------------------------------------------------------------------ |
| Web app   | `apps/web`           | Next.js UI                                                               |
| API       | `apps/api`           | NestJS REST API, sign-in with Better Auth                                |
| Worker    | `apps/worker`        | Runs tests with Playwright, takes jobs from a PostgreSQL queue (pg-boss) |
| Recorder  | `apps/extension`     | Chrome Manifest V3 extension                                             |
| Contracts | `packages/contracts` | Zod schemas, the single source for OpenAPI and the typed client          |
| Database  | `packages/db`        | Prisma schema, migrations, seed (PostgreSQL)                             |
| Connector | `packages/mcp`       | MCP server that lets Claude use FlowTest Genius                                 |

Playwright is imported only by `packages/playwright-adapter`. The browser talks to one origin; Caddy routes `/api/*` to the API. The reasons behind each choice are in [docs/adr](docs/adr).

## Connect to Claude

1. Sign in as an Owner or Admin and open **Integrations, Claude and Codex integration**.
2. Download the connector file and press **Create connector token**. The token is shown once.
3. Run the command shown, for example `claude mcp add flowtest -e FLOWTEST_URL=https://flowtest.example.com -e FLOWTEST_TOKEN=ft_... -- node flowtest-mcp.mjs`.
4. Ask Claude: "List my FlowTest projects."

Details, limits and safety notes are in [docs/CLAUDE_CONNECTOR.md](docs/CLAUDE_CONNECTOR.md).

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

## Quick install

One command on a computer or server that has Docker (about five minutes):

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash
```

It downloads the ready-made images, creates new secrets and starts everything. Steps, settings and how to check it works: [docs/QUICK_INSTALL.md](docs/QUICK_INSTALL.md). The same steps are in the app under Admin, Install on your own server.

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

## Contributing, security and license

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request, and [SECURITY.md](SECURITY.md) to report a vulnerability privately. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

FlowTest Genius AI is released under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for third-party license notes.
