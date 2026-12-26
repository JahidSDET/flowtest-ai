<p align="center"><img src="docs/images/logo-qa.png" alt="FlowTest QA" width="360"></p>

# FlowTest QA

**Test your web app by clicking through it once. Then run the test again whenever you like.**

FlowTest QA is free, open-source test automation you run on your own server. Record a test in Chrome, or ask Claude or Codex to write it. Read and edit it as plain-language steps, run it in real browsers, and export it as ordinary Playwright TypeScript. Your tests, screenshots and secrets stay on a server you control.

[![Watch the tutorial](https://img.youtube.com/vi/ZE4_eUsuA_U/maxresdefault.jpg)](https://www.youtube.com/watch?v=ZE4_eUsuA_U)

_Click the picture to watch the tutorial on YouTube._

## Start in 10 minutes

You need one computer or server with [Docker](https://docs.docker.com/get-docker/) running (Windows: use WSL2 or Git Bash). Then run:

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash
```

Press Enter when it asks for an address, wait about five minutes, then open **http://localhost**. Create your account and say yes to the sample project.

Next, follow **[Your first test in 10 minutes](docs/FIRST_TEST.md)**. It takes you from the setup page to a passing test.

More ways to install (a server with a domain name, no internet, client installs): [docs/QUICK_INSTALL.md](docs/QUICK_INSTALL.md) and [docs/INSTALL.md](docs/INSTALL.md).

## Who it is for

- **Manual testers** who want automation without writing code.
- **SDETs and developers** who want plain Playwright code they own, with a friendly editor and replay on top.
- **Small teams** that want to keep test data on their own server.

If FlowTest QA is useful to you, a star on this page helps other testers find it.

## See it work

| Plan and organize your tests                    | Replay a failed step                            |
| ----------------------------------------------- | ----------------------------------------------- |
| ![Tests and suites](docs/images/dashboard.webp) | ![Step-by-step replay](docs/images/replay.webp) |

## Help and links

- **Guides:** [first test](docs/FIRST_TEST.md), [user guide](docs/USER_GUIDE.md), [Claude connector](docs/CLAUDE_CONNECTOR.md), [Codex connector](docs/CODEX_CONNECTOR.md).
- **Found a bug or want a feature?** [Open an issue](https://github.com/jahidsdet/flowtest-ai/issues/new/choose); there is a short form for each.
- **Need help setting it up for your team?** Write to Jahidul Islam, the developer: jislam.tester@gmail.com.
- **Website:** https://flowtestqa.flowgenius.tech (the same guides are in this repository, so you never need the website).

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
| Connector | `packages/mcp`       | MCP server that lets Claude use FlowTest QA                              |

Playwright is imported only by `packages/playwright-adapter`. The browser talks to one origin; Caddy routes `/api/*` to the API. The reasons behind each choice are in [docs/adr](docs/adr).

## Connect to Claude

1. Sign in as an Owner or Admin and open **Integrations, Claude and Codex integration**.
2. Download the connector file and press **Create connector token**. The token is shown once.
3. Run the command shown, for example `claude mcp add flowtest -e FLOWTEST_URL=https://flowtest.example.com -e FLOWTEST_TOKEN=ft_... -- node flowtest-mcp.mjs`.
4. Ask Claude: "List my FlowTest projects." Not sure what to ask for? Open **Prompt templates** in the app, fill in a short form and paste the copied request into Claude, Codex or Cowork.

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

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request (it explains the [contributor agreement](CLA.md)), and [SECURITY.md](SECURITY.md) to report a vulnerability privately. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

FlowTest QA is released under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for third-party license notes. The code is free to use and change; the name and logo have their own rule in [TRADEMARK.md](TRADEMARK.md).
