# Request headers (ModHeader style)

Add, change or remove HTTP headers on the requests your tests send, without touching a test step. Typical uses: pass a staging gate (`X-Env: staging`), send an access token, turn a feature flag on, or take off a header a proxy adds.

## Per environment

In the project's **Environments and variables** tab, press **Request headers** on an environment and add rows:

| Setting                        | Meaning                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Use this header                | Untick to keep the row but stop sending it.                                                                                                                    |
| Set / Remove                   | Set adds the header or replaces the one the page sends; Remove takes it off.                                                                                   |
| Name / Value                   | The value may use `{{variables}}` (for example `Bearer {{apiToken}}`).                                                                                         |
| Secret                         | The value is stored encrypted, shown as hidden and replaced by `***` in reports and errors. Leave the box empty later to keep the saved value.                 |
| This site only / Every address | "This site only" (default) sends the header only to the environment's own address, so a token never goes to a third party, even when the site redirects there. |

Headers apply to **browser pages** (every request the page makes: documents, scripts, fetch calls) and to **API steps**. An API step's own header with the same name wins.

Some headers belong to the browser (`Host`, `Content-Length`, `Connection` and similar) and are refused.

## Per test

In a test, open **Request headers for this test**. A header with the same name replaces the environment's; **Remove** takes the environment's header off for this test. Test headers apply to the environment's own site. Put secret values in a secret variable and write `{{name}}`.

## Claude and Codex

`list_environment_headers` and `set_environment_headers` (see `docs/CLAUDE_CONNECTOR.md`). A saved test definition may hold `"headers": [{ "name": "X-Feature", "action": "set", "value": "{{flag}}", "enabled": true }]`.

## Export

The exported Playwright project sends the environment's "Set" headers through `extraHTTPHeaders` in `playwright.config.ts` (`support/flowtest.ts` holds the values). Secret values are not exported: put them in `.env` as `HEADER_<NAME>` (for example `HEADER_AUTHORIZATION`). A test's own headers become a `test.use` block. Playwright has no setting to remove a header or to limit one to a single site, so "Remove" rows are left out and every header goes to every address in the exported project; the export warns about this.

## Good to know

- Headers work in every browser. Firefox and WebKit cannot change headers on a redirect themselves, so while a run has headers FlowTest follows redirects for them. Two small differences follow: a script that asks for `response.url` or `response.redirected` after a redirect sees the first address, and a form post that a site redirects with status 307 or 308 keeps the first address in the address bar.
- The **Send** button in the API editor uses the same headers. Look at page, the live recorder and trying custom code do not yet.
- **Remove** works on headers a page or step adds itself (for example a custom `X-Page`). Headers the browser's network layer always adds (such as `Accept-Language`) come back and cannot be removed.

- Headers on a different origin than the page can make the browser ask the server for permission first (a CORS preflight). Keep the default "This site only" unless you need more.
- Keys: secret header values are encrypted with the install key like secret variables, and `rotate-key` re-encrypts them.
