# FlowTest AI: instructions for Claude Code

One reusable platform for every client install. Ask of every change: can the next client get this by configuration, without a code change?

## Layout

- `apps/web` Next.js app. `apps/api` NestJS API. (`apps/extension` Chrome recorder arrives in M4.)
- `packages/contracts` Zod schemas, the single source for OpenAPI. `packages/api-client` typed client generated from it.
- `e2e` Playwright browser tests of the whole app. `deploy/install` the client install bundle (compose file, install, upgrade, backup, restore and rotate-key scripts); new encrypted columns must be added to `apps/api/src/cli/rotate.ts`.
- `packages/db` Prisma schema, migrations, seed. `packages/test-format` the versioned test JSON format (schema, migrations, plain-language descriptions, diff). `packages/ui` design tokens. `packages/config` shared ESLint.
- `packages/mcp` the Claude connector (MCP over stdio): tools in `src/tools.ts` call the REST API with a scoped API token; `pnpm --filter @flowtest/mcp build` also writes the one-file bundle that the web app serves at `/flowtest-mcp.mjs`. Add a tool by adding it to `TOOLS` and allowing its endpoint in `apps/api/src/auth/token-scopes.ts`. Guide in `docs/CLAUDE_CONNECTOR.md`.
- The implementation plan is in `docs/phase-1-plan.md`; read it before starting a milestone.
- `packages/playwright-adapter` turns tests into an exportable Playwright project (golden files in `src/__golden__`, update with `vitest -u` and review the diff). Exported code only names `@playwright/test`; nothing in the apps imports Playwright. `pnpm --filter @flowtest/playwright-adapter export-run` installs and runs the exported sample against `demo/server.mjs` (CI job `export-run`). Bumping Playwright means changing `PLAYWRIGHT_VERSION` and the golden files.
- `packages/playwright-import` does the reverse: it reads plain Playwright test files as text (parsed, followed, never run) and makes steps. `src/interpreter.ts` follows the code, `src/api.ts` maps Playwright calls to steps. Anything without a step must call `fail(reason)`, so it is shown and marked, never dropped silently. A new step type usually deserves a mapping here.

## Rules

- Strict TypeScript. No `any` without a comment explaining why.
- Packages depend inward only: apps use packages, packages never import apps.
- New endpoint: add it to `packages/contracts/src/registry.ts`, run `pnpm gen`, then implement it in the API. Generated `openapi.json` and `schema.ts` are committed; CI fails if they are stale.
- UI is built from the shared parts in `apps/web/src/components/ui` (PageHeader, MetricCard, StatusBadge, DataTable, ConfirmationDialog, toasts, RightContextPanel) and the tokens in `packages/ui`; do not restyle pages one by one. Untrusted text is only ever rendered as React text, links and image addresses go through `safeUrl`.
- Anything that makes the server reach a user-supplied address goes through `checkTarget` in `packages/server-kit` (SSRF policy). Open browsers with `launchGuarded` (`packages/playwright-adapter`), never `chromium.launch`: request interception alone misses redirects.
- All UI strings go through `t()` in `apps/web/src/lib/i18n.ts`. Plain language; errors say how to fix the problem.
- The browser only talks to its own origin; Caddy (or the Next.js rewrite in dev) routes `/api/*` to the API.
- Never commit `.env`, secrets or client data.
- Every change goes through a pull request; keep CI green.

## Commands

`pnpm test:e2e` (needs `DATABASE_URL`, a built app and a browser: see `e2e/playwright.config.ts`), `pnpm test:scripts` (install scripts, fake Docker), `pnpm install`, `pnpm gen`, `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:migrate`, `pnpm db:seed`.
Windows: run inside WSL2 or Git Bash; Docker Desktop for `docker compose up --build`.
