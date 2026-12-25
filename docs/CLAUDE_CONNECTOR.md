# Connect Claude to FlowTest QA

Claude Code (or Claude Desktop) can list your projects, write tests, run them and read the results. Everything stays inside your network: the connector runs on your own computer and calls your FlowTest QA.

## Set up (5 minutes)

1. Sign in as an Owner or Admin and open **Integrations, Claude and Codex integration**.
2. Download `flowtest-mcp.mjs` (one file; needs Node 22 or newer on your computer).
3. Check the address (the one you open FlowTest QA at) and press **Create connector token**.
4. Copy the command into a terminal, for example:
   `claude mcp add flowtest -e FLOWTEST_URL=https://flowtest.example.com -e FLOWTEST_TOKEN=ft_... -- node flowtest-mcp.mjs`
5. In Claude, ask: "List my FlowTest projects."

The token is shown once. You can revoke it under **API tokens**; the connector stops working at once.

## Without downloading anything (remote connector)

FlowTest QA also answers MCP over HTTPS at `https://<your FlowTest QA>/api/v1/mcp`, so Claude Code needs no Node install and no file:

`claude mcp add --transport http flowtest https://flowtest.example.com/api/v1/mcp --header "Authorization: Bearer ft_..."`

It uses the same API token and the same limits as the local file: the endpoint has no powers of its own and passes every call to the normal API. It is stateless and sits under `/api`.

## Claude on the web, desktop and phones (sign in, no token)

In Claude, open Settings, Connectors, **Add custom connector**, and paste `https://<your FlowTest QA address>/api/v1/mcp`. Claude sends you to FlowTest QA: sign in, choose what it may do (look, edit tests, run) and which projects, and press Allow. Claude refreshes its access by itself; the connection lasts 90 days (`OAUTH_GRANT_DAYS`). See and disconnect apps under Integrations, Claude and Codex integration, **Connected apps**.

Needs: FlowTest QA reachable from the internet over https at `APP_URL` (Claude's servers make the calls), and the proxy sending `/.well-known/oauth-*` to the API (the shipped Caddyfiles do). Install settings and the threat model: `docs/oauth-threat-model.md`.

## Not sure what to ask?

Open **Prompt templates** in the left menu (under Testing, after Custom steps & checks). Choose **One test** or **Test suite**, pick the project and environment, say what to test and press **Copy prompt**, then paste the text into Claude, Codex or Cowork. It lists UI projects only, and the prompt is written in English. The text is made in your browser and never contains a password.

## What Claude can do

| Tool                                                                                                                                                                                                                                                                                                                                                         | What it does                                                                                                                                                                                                                                   | Token scope |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `get_test_format_guide`, `validate_test`                                                                                                                                                                                                                                                                                                                     | Learn the step format, check steps without saving                                                                                                                                                                                              | none        |
| `list_projects`, `list_suites`, `list_tags`, `list_tests`, `get_test`, `list_test_versions`, `list_environments`, `list_environment_headers`, `list_data_tables`, `list_page_elements`, `list_custom_items`, `get_page`                                                                                                                                      | Look around                                                                                                                                                                                                                                    | read        |
| `list_runs`, `get_run`, `wait_for_run`                                                                                                                                                                                                                                                                                                                       | Read results                                                                                                                                                                                                                                   | read        |
| `create_suite`, `update_suite`, `set_project_sign_in`, `create_page`, `add_page_element`, `create_data_table`, `import_data_table` (CSV or JSON text), `create_step_group`, `import_playwright_tests` (existing Playwright files; `preview` shows the result first), `create_test`, `update_test_details`, `save_test_steps`, `create_environment`, `update_environment`, `set_environment_headers` | Write tests (every save is a new version; old ones stay)                                                                                                                                                                                       | write       |
| `look_at_page`                                                                                                                                                                                                                                                                                                                                               | Open one page in a private browser on the worker and read its buttons, links, fields (with ready locators), text and a picture. Look only: never clicks, types or logs in. Needs the run scope; subject to the install's blocked-address rules | run         |
| `run_test`, `run_suite`, `run_by_tag`, `cancel_run`                                                                                                                                                                                                                                                                                                          | Run tests                                                                                                                                                                                                                                      | run         |

`create_environment` and `update_environment` can save an environment's login (`username`, `password`). The password is stored encrypted and no tool ever returns it, but anything you type to Claude passes through that conversation, so prefer entering passwords in the Environments tab and let Claude use `{{username}}` and `{{password}}` in steps.

`set_environment_headers` saves request headers (like the ModHeader add-on) for an environment. Mark tokens as secret; they are stored encrypted and never returned. See `docs/REQUEST_HEADERS.md`.

There is no tool to delete anything, reveal secrets, or change members and settings. Claude acts with the role of the person who made the token, so a Viewer's token cannot write.

Using OpenAI Codex? See `docs/CODEX_CONNECTOR.md`: the same connector works there.

## Files: upload and download steps

- `uploadFile` attaches a file to a file field. The file (name, content as text or base64, up to 1 MB) is stored inside the test, so Claude can write small text or CSV files itself.
- `downloadFile` clicks a button or link, waits for the download and checks the file name, ending (for example `pdf`), and size. It can keep the file name as a variable. Reading the contents of a downloaded file is not supported yet.
- Both are exported as plain Playwright code (`setInputFiles`, `waitForEvent('download')`). They need a UI test.

## Drag and drop, and new tabs

- `dragDrop` picks up the element in `target` and drops it on the element in `to`. Add an assert step after it to check the result.
- When a click opens a new tab or window, add `switchTab` right after it (`which`: `newest`, or `first` to go back, or `urlContains` with part of the address). Every later step acts on that tab. `closeTab` closes it and goes back.
- Both are exported as plain Playwright code. A step group's function returns the tab it ends on, so a switch inside a group carries on after it. Page objects stay on the tab they were made for.

## Saved login, ordered suites and the title check

- `update_suite` sets how a suite runs. `ordered: true` runs its tests one after another in their listed order (`stopOnFailure` defaults to true: the rest are skipped, as Cancelled, once a test did not pass). `loginTestId` names a test of the suite that signs in: it runs first, and the other tests of that suite run start already signed in (the sign-in is kept encrypted and deleted when the suite run ends; if the sign-in test fails the others are skipped). Put the sign-in steps in that one test and leave them out of the others.
- `set_project_sign_in` chooses the one test that signs in. Then `create_test` and `update_test_details` take `startSignedIn: true`, and that test starts already signed in in any run (single test, suite, tag or schedule). The login is kept for 30 minutes per environment (`SAVED_LOGIN_MINUTES` on the worker), encrypted, and a test that begins with the same steps as the sign-in test (for example the same Sign in step group) has them skipped.
- `assertTitle` checks the page title (`text`, with `match` of `contains` or `equals`). It is exported as `toHaveTitle`.

## Phones and touch steps

- `run_test`, `run_suite`, `run_by_tag` and `look_at_page` take `viewport`: `iphone-17` or `pixel-10` acts as that phone (screen, touch, mobile site). `desktop`, `laptop`, `tablet` and `mobile` only set the window size.
- `swipe`, `longPress`, `doubleTap` and `rotate` are steps for runs on a phone. In any other run they fail with a message that says so.

## Limits and safety

- A token can be limited to some projects (Integrations, Claude and Codex integration, API tokens).
- Per token and minute: 120 reads, 30 changes, 10 run starts.
- Runs go through the same target blocking as the app (`BLOCK_PRIVATE_TARGETS`, `TARGET_ALLOW_HOSTS`).
- Text from the tested site (page text, error messages) comes back as data; the connector tells Claude not to treat it as instructions.
- Claude Code asks you before it runs tools that change something, because the tools are marked read-only or not.

## Use with the Playwright browser tool

For a site Claude has not seen, add the Playwright MCP next to FlowTest QA so Claude can open the page first:
`claude mcp add playwright -- npx @playwright/mcp@latest`
Claude explores with it, then saves the test with `create_test` and runs it with `run_test`. FlowTest QA always does the running, so you keep history, screenshots and traces. The browser tool runs on your computer: use a test account and a clean browser profile, and note that offline computers need the browsers installed beforehand.

## Troubleshooting

- "Could not reach FlowTest QA": open the address in your browser from the same computer; check `FLOWTEST_URL`.
- "That API token is not valid": the token was revoked or mistyped; create a new one.
- "Not allowed" or "not found": the token lacks the scope or the project. Create one with the right access.

## Tests made by Claude

A test created through the connector is marked "Made by Claude" and "Review needed" in the test list. Open it, read the steps, run it, then press **Looks good**. Only a signed-in person can do that; a token cannot.

## The workflow Claude follows

Claude is told to work in the same order every time: pick the project, look at each page, write steps that end with a check, validate, save, run, and, if the run fails, read the report, explain the cause and fix the test only when the test was wrong. In the app, the page Get started > Claude workflow guide shows what to say and example messages. The same text is in the connector instructions and in `get_test_format_guide`.
