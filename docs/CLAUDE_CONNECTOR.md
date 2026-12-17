# Connect Claude to FlowTest

Claude Code (or Claude Desktop) can list your projects, write tests, run them and read the results. Everything stays inside your network: the connector runs on your own computer and calls your FlowTest.

## Set up (5 minutes)

1. Sign in as an Owner or Admin and open **Settings, Connect to Claude**.
2. Download `flowtest-mcp.mjs` (one file; needs Node 22 or newer on your computer).
3. Check the address (the one you open FlowTest at) and press **Create connector token**.
4. Copy the command into a terminal, for example:
   `claude mcp add flowtest -e FLOWTEST_URL=https://flowtest.example.com -e FLOWTEST_TOKEN=ft_... -- node flowtest-mcp.mjs`
5. In Claude, ask: "List my FlowTest projects."

The token is shown once. You can revoke it under **API tokens**; the connector stops working at once.

## What Claude can do

| Tool                                                                                                                | What it does                                             | Token scope |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------- |
| `get_test_format_guide`, `validate_test`                                                                            | Learn the step format, check steps without saving        | none        |
| `list_projects`, `list_suites`, `list_tests`, `get_test`, `list_test_versions`, `list_environments`                 | Look around                                              | read        |
| `list_runs`, `get_run`, `wait_for_run`                                                                              | Read results                                             | read        |
| `create_suite`, `create_test`, `update_test_details`, `save_test_steps`, `create_environment`, `update_environment` | Write tests (every save is a new version; old ones stay) | write       |
| `run_test`, `run_suite`, `cancel_run`                                                                               | Run tests                                                | run         |

`create_environment` and `update_environment` can save an environment's login (`username`, `password`). The password is stored encrypted and no tool ever returns it, but anything you type to Claude passes through that conversation, so prefer entering passwords in the Environments tab and let Claude use `{{username}}` and `{{password}}` in steps.

There is no tool to delete anything, reveal secrets, or change members and settings. Claude acts with the role of the person who made the token, so a Viewer's token cannot write.

## Limits and safety

- A token can be limited to some projects (Settings, API tokens).
- Per token and minute: 120 reads, 30 changes, 10 run starts.
- Runs go through the same target blocking as the app (`BLOCK_PRIVATE_TARGETS`, `TARGET_ALLOW_HOSTS`).
- Text from the tested site (page text, error messages) comes back as data; the connector tells Claude not to treat it as instructions.
- Claude Code asks you before it runs tools that change something, because the tools are marked read-only or not.

## Use with the Playwright browser tool

For a site Claude has not seen, add the Playwright MCP next to FlowTest so Claude can open the page first:
`claude mcp add playwright -- npx @playwright/mcp@latest`
Claude explores with it, then saves the test with `create_test` and runs it with `run_test`. FlowTest always does the running, so you keep history, screenshots and traces. The browser tool runs on your computer: use a test account and a clean browser profile, and note that offline computers need the browsers installed beforehand.

## Troubleshooting

- "Could not reach FlowTest": open the address in your browser from the same computer; check `FLOWTEST_URL`.
- "That API token is not valid": the token was revoked or mistyped; create a new one.
- "Not allowed" or "not found": the token lacks the scope or the project. Create one with the right access.
