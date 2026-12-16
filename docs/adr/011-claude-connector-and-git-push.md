# ADR 011: Claude connector (local MCP) and one-way Git push

Status: accepted

## Context

Clients run FlowTest inside their own network. Claude should be able to write and run tests there, and the Playwright script should be able to live in the client's Git repository, without opening the install to the internet and without a second place where tests are edited.

## Decision

- **Connector.** `packages/mcp` is an MCP server over stdio. Claude Code or Desktop starts it on the person's machine; it calls the existing REST API with an API token. No new server surface and nothing exposed to the internet. It ships as one bundled file served at `/flowtest-mcp.mjs`. A remote `/mcp` endpoint can reuse the same tools later for clients reachable from claude.ai.
- **Tokens.** `ApiToken.scopes` (run, read, write; write includes read) and `projectIds` narrow what a token can do on top of its creator's role. `apps/api/src/auth/token-scopes.ts` is the allow list; nothing deletes, reveals secrets, or changes members and settings. Per-token rate limits: 120 reads, 30 changes, 10 run starts a minute.
- **No AI inside the connector.** It only reaches FlowTest's own data. Claude does the thinking on the person's side.
- **Playwright MCP.** Claude may explore a site with it and then save the test through the connector. FlowTest stays the runner (queue, retries, traces, history).
- **Git push is one way and Playwright only.** The pushed folder is generated from the tests and replaced on every push. The FlowTest JSON never goes to Git, so there is no pull, merge or conflict screen; moving tests between installs stays with bundle export and import. Each push is either straight to the branch or a new branch with a pull request, chosen per push.
- **Git engine.** The `git` binary in the API image, on a fresh shallow clone per push, never forced. Sign-in is a token (sent in an environment variable, never on the command line) or a generated ed25519 deploy key. Both are stored with SecretBox and covered by `rotate-key`. Hosts pass `checkTarget` and `GIT_ALLOW_HOSTS`.
- **Hand edits.** The latest few hashes of each file FlowTest wrote are kept; a file in Git that matches none was edited by hand and is only replaced after confirmation.

## Consequences

- The API image contains `git` and `openssh-client`.
- A push runs inside the API request (one at a time per project). A very large repository or slow server is cut off after two minutes.
- SSH deploy keys have unit tests for key format but were not exercised against a real SSH server in CI.
