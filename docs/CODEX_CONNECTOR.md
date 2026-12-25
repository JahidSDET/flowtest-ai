# Connect OpenAI Codex to FlowTest Genius

Codex (the CLI and the IDE extension) speaks MCP, the same protocol as the Claude connector, so it reads and writes FlowTest Genius tests with the same tools, limits and token scopes. See `docs/CLAUDE_CONNECTOR.md` for the tool list; nothing in FlowTest Genius is Claude-only.

## Remote connector (nothing to download)

1. Sign in as an Owner or Admin, open **Integrations, Claude and Codex integration**, check the address and press **Create connector token**.
2. In a terminal:

   ```
   export FLOWTEST_TOKEN=ft_...
   codex mcp add flowtest --url https://flowtest.example.com/api/v1/mcp --bearer-token-env-var FLOWTEST_TOKEN
   ```

   Codex stores only the variable's name in `~/.codex/config.toml`, never the token. The same thing by hand:

   ```toml
   [mcp_servers.flowtest]
   url = "https://flowtest.example.com/api/v1/mcp"
   bearer_token_env_var = "FLOWTEST_TOKEN"
   ```

3. Start Codex and ask: "List my FlowTest projects."

## Sign in instead of a token (OAuth)

`codex mcp add flowtest --url https://flowtest.example.com/api/v1/mcp` then `codex mcp login flowtest`. Codex opens FlowTest Genius in your browser; sign in, choose what it may do and which projects, and press Allow. Same rules as for Claude on the web: FlowTest Genius must be reachable at `APP_URL` and the proxy must send `/.well-known/oauth-*` to the API. Connected apps are listed (and can be disconnected) under Integrations, Claude and Codex integration.

## Local file (stdio)

Download `flowtest-mcp.mjs` from the same settings page (Node 22 or newer), then:

```
codex mcp add flowtest --env FLOWTEST_URL=https://flowtest.example.com --env FLOWTEST_TOKEN=ft_... -- node flowtest-mcp.mjs
```

## Notes

- Codex's own MCP commands change between releases; if a flag is rejected, run `codex mcp add --help` or check <https://developers.openai.com/codex/mcp>. The connector side does not change.
- `look_at_page` (Phase 6) works for Codex too: it opens a page on the FlowTest Genius worker and returns the elements with ready locators.
