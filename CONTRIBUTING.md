# Contributing to FlowTest QA

Thanks for helping. FlowTest QA is one reusable platform for every client install, so the question for every change is: can the next install get this by configuration, without a code change?

## Set up

Follow **Quick start (development)** in the [README](README.md). You need Node 22, pnpm 10 and Docker for PostgreSQL.

## Rules of the road

- Open a pull request from a branch; every change goes through review and CI must be green.
- Run `pnpm lint`, `pnpm typecheck` and `pnpm test` before you push.
- New endpoint: add it to `packages/contracts/src/registry.ts`, run `pnpm gen`, then implement it in `apps/api`. Commit the regenerated `openapi.json` and `schema.d.ts`; CI fails when they are stale.
- All UI text goes through `t()` in `apps/web/src/lib/i18n.ts`. Use plain language; error messages say how to fix the problem.
- Strict TypeScript. No `any` without a comment that says why.
- Packages depend inward only: apps use packages, packages never import apps. Only `packages/playwright-adapter` imports Playwright.
- The browser talks only to its own origin; `/api/*` is routed to the API.
- Never commit `.env` files, secrets or client data, not even in tests. Use obviously fake values.
- Decisions that shape the design are written down in `docs/adr`. Add one when you change direction.

## Pull requests

Describe what changed and why, and how you checked it. Keep them small and focused. By opening a pull request you agree to the [contributor agreement](CLA.md): your work is released under the [Apache License 2.0](LICENSE), and the project owner may also offer it under other terms, for example in a commercial version. The pull request form has a box to tick.

## Security problems

Do not file them as public issues. See [SECURITY.md](SECURITY.md).
