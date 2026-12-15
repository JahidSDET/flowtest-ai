# ADR 004: Zod contracts are the single source for OpenAPI and the client

Status: accepted (M1)

Request and response shapes are Zod schemas in `packages/contracts`. A registry turns them into `openapi.json` (served at `/api/v1/openapi.json`), and `openapi-typescript` plus `openapi-fetch` produce the typed web client. `pnpm gen` regenerates everything; CI fails if the result differs from what is committed. The API validates with the same schemas, so server, docs and client cannot drift.
