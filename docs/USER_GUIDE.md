# FlowTest QA user guide

FlowTest QA turns what you do in a browser into a test you can read, fix, run and export as Playwright code. You do not need to write code. Aim: your first test, recorded, edited and exported, in under 10 minutes.

## 1. Sign in and look around

Open the address your admin gave you and sign in. The **Dashboard** shows your projects, how many tests each has, the last run result and the latest changes. Press **Ctrl+K** from anywhere to search projects, tests and step groups or to jump to an action; press **?** to see all shortcuts.

The sidebar collapses to icons. The path at the top shows where you are.

## 2. Projects and environments

A **project** is one app you test. Open **Projects** and create one (QA Engineers, Admins and Owners). Under **Environments and variables** add the address of the app, for example `https://staging.example.com`; mark one as the default. A variable such as `username` can be used in steps as `{{username}}`. Mark passwords and keys as **secret**: they are encrypted, masked, and never exported.

**Login for the site.** An environment can also save a **login name** and a **password** (both optional). Tests read them as `{{username}}` and `{{password}}`, so a sign-in test uses `{{baseUrl}}`, `{{username}}` and `{{password}}` instead of real values, and the same test works on staging and production with different logins. The password is stored encrypted and is never shown again: the list only says "password saved". To change it, type a new one; leave the box empty to keep it; tick "Remove the saved password" to delete it. The password is masked in run logs and reports and left out of exports and the audit log (exports list `password` by name only, so put it in the exported project's `.env`). A variable with the same name as the login ({{username}}, {{password}}) is overridden by the environment's saved login. QA Engineers, Admins and Owners can edit it, like any environment.

## 3. Record steps

Two ways:

- **In FlowTest QA:** open a test, go to **Steps** and press **Record steps**. Enter the start address and use the page that appears: click, type, scroll. Each action becomes a step added to that test. This browser runs on the FlowTest QA server, so it cannot reach sites behind your VPN.
- **Chrome plugin:** for sites behind your VPN or on your own network. In the test's Steps tab, open **Record with the Chrome plugin** for the install steps, enter your FlowTest QA address in the plugin, and press Start on the page you want to test. Press **Stop and save test** and the recording appears in the project as a new draft test.

Passwords you type are replaced by `{{password}}`, never saved.

## 4. Read and edit the steps

Open the test. Steps are sentences: "Click the Sign in button", "Type {{username}} into Email". You can:

- reorder, edit or delete a step; tick several steps to delete them in one go;
- add a **check** ("the page shows Welcome", "the address contains /dashboard", "the page title is Dashboard");
- add a **wait** only when the page really needs one;
- reuse steps with a **step group** (for example "Sign in") so a change is made once;
- repeat a test with different values using a **data table**: each row runs once, columns are `{{variables}}`. Build the table by hand, or import a CSV, Excel (.xlsx) or JSON file on the Data tables page (the first row holds the column names; the file is read once and its rows are stored in the table, so runs never depend on the file; up to 1000 rows and 50 columns; column names with spaces are renamed, for example `First name` becomes `First_name`).
  - **Link a test to a table.** Every table of the project is in the **Data table** list when you create a test and in the test's editor. **Rows to use** decides how much of it runs: all rows, only the rows that have a value in a column (for example `Case` is `TC-105`), or one row by its number. The line below it says how many times the test will run.
  - **See who uses a table.** The table's card and page show the tests that use it. If you delete a table that tests use, FlowTest QA lists them first; they fail until you choose another table for them.
  - **Download a table.** **Download CSV** on the table's page saves it as a file for Excel or Google Sheets. To use an edited file, import it again; that makes a new table.
  - **Deleting a test keeps its table.** If no other test uses that table, the delete box offers to remove it too.

Every save makes a new **version**. Open **Version history** to compare two versions step by step and restore an old one (restoring adds a new version; nothing is lost).

Status: **Draft** (still being built), **Ready** (trusted), **Deprecated** (kept for reference). Statuses always show a word as well as a color.

## 5. Run it

Press **Run** on a test or suite. The run page shows each step live with its screenshot and logs. Retries and timeouts can be set per run. Compare two runs side by side to see what changed. Schedules (Project > Schedules) run a test or suite at times you choose, in your time zone. Alerts tell your team in Slack or email when a test starts failing and when it passes again (Integrations in the left menu, see [ALERTS.md](ALERTS.md)).

**Start a test already signed in.** In **Project settings**, under "Sign in once for tests that start signed in", choose the test that signs in (one test, for example one that uses your Sign in step group). Then open any test and tick **Start already signed in** (or select several tests in the list and use the "Signed in or out" menu). That is all: no suite is needed, and it works for one test, a suite, a tag or a schedule. The first such run signs in, and the saved login is reused for 30 minutes (an admin can change this with `SAVED_LOGIN_MINUTES`), so the next tests skip the sign-in. If the test begins with the same steps as the sign-in test, for example the same Sign in step group, those steps are skipped; start it on the page it tests, and add a "Go to" step if it relied on landing there after signing in. The saved login is stored encrypted, separately for each environment, and **Forget login** in Project settings deletes it at once (do this after changing a password). Tests are marked signed out until you tick the box, so nothing changes by itself. Keep it off for tests about the sign-in itself (wrong password, sign out, change password): a test that signs the user out for real can end the shared login for the tests after it, until it expires. Under the tick box a note tells you which first steps count as the sign-in and are skipped when the test runs. If the test seems to sign in with steps of its own, the note asks you to delete them; otherwise it says that nothing is skipped. If the sign-in test fails, the tests that need it stop with an error that says so.

**Sign in once for a whole suite.** Open a suite and, under **How this suite runs**, choose **Saved login: the test that signs in**. That test runs first. When it passes, FlowTest QA keeps the browser's sign-in (cookies and local storage) for the rest of this run, and every other test of the suite starts already signed in, so they skip the login steps. This makes suites faster, leaves less to break, and avoids sites that limit how often you can sign in. If the sign-in test fails, the other tests are skipped (shown as Cancelled, with the reason) because they could not work anyway. The saved sign-in is a live session: it is stored encrypted, used only by that suite run, and deleted when the run ends. It does not carry over to the next run, and it applies to suite runs only, not to a single test. A test that must begin signed out (for example the login test itself) simply stays out of this setting.

**Run tests in order.** By default the tests of a suite run side by side. Turn on **Run the tests one after another, in the order listed** for flows that build on each other, such as create, then edit, then delete. Put the tests in order with the arrows next to each test on the suite page. By default the suite stops at the first test that did not pass: the tests after it are skipped (Cancelled, with the reason) rather than failing for a reason that is not their own. Turn off **Stop at the first test that does not pass** to run them all anyway. Values saved by one test (for example a generated email) reach the next ones as before. Ordered tests run one at a time, so an ordered suite is slower than the same tests side by side.

**Why did it fail?** When a browser test fails, open its run or report and press **Replay step by step**. The replay opens on the step that failed. For every step you see the page before and after it, a red frame around the element it used, the error, the requests the page made and what the browser reported. Use **Play**, **Previous** and **Next**, the slider, or the left and right arrow keys. Steps inside a step group are listed under it. If you know Playwright, **Download trace** on the same run gives you a file for Playwright's own trace viewer.

**Choose a browser.** Tests run in Chromium unless you pick another: Firefox, WebKit (the engine inside Safari) or Edge. Choose it next to **Run test**, above the suites and tags on the Runs page, on a schedule, or as the project's default in Settings. A browser marked "not installed" needs an admin to add it (Admin guide, "More browsers"). Steps are recorded in Chromium and work in every browser.

**Run on a phone.** Next to the browser, choose **iPhone 17** or **Android (Pixel 10)** as the device. The site then gets that phone's screen, touch and mobile pages, and every click becomes a tap, so the tests you already have work on a phone too. You can choose it for one run, for suites and tags, on a schedule, in the recorder, or as the project's default. FlowTest QA acts as the phone inside a desktop browser engine: WebKit for the iPhone when this server has it, otherwise Chromium. It is not a real phone, and it does not test native apps. Firefox cannot act as a phone. The window sizes in the same list only change the size.

**Touch steps.** "Swipe", "Press and hold", "Double tap" and "Turn the phone" are steps for tests that run on a phone; in any other run they stop with a message that says so. The direction of a swipe is the way the finger moves: up scrolls down, left shows the next picture of a carousel. You do not need a swipe to reach something further down the page, because every step scrolls to its element by itself. In an exported project these steps come with a small helper file, `support/touch.ts`, and the test runs as the phone in Chromium.

## 6. Export

On a test or suite choose **Export**. You see the generated code (read-only, highlighted) and can copy one file or download a ZIP Playwright project. In the ZIP:

```bash
npm install
npx playwright install chromium
cp .env.example .env     # fill in secret values
npx playwright test
```

Commit it to your own Git repository; it runs in any CI without FlowTest QA.

## Tips

- Prefer checks that a real user would notice ("the Welcome heading is visible") over exact wording that changes often.
- Give tests names that say the goal: "Guest can check out".
- One test, one purpose. Use step groups for shared parts.
- If a step fails because a button changed, edit that step's target and save; you do not re-record the test.

## Working with Claude

To write, change and run tests by talking to Claude, ask your admin for the connector (Integrations, then Claude and Codex integration). Claude saves tests as drafts: read every step and run the test once before you rely on it.

### Prompt templates

Not sure what to type? Open **Prompt templates** in the left menu (under Testing, after Custom steps & checks). It has two cards: **One test** and **Test suite**.

1. Pick the project and environment, and the suite the tests go in.
2. Choose how the tests sign in (already signed in, signs in itself, or none), what data to use, and what should happen when Claude is done (create, run and report is the default).
3. Fill in the page or feature and what to check. Open **More options** for browser or phone, tags, "ask me first" and similar choices. Add anything else under Extra notes.
4. Read the **Preview**, press **Copy prompt**, and paste it into Claude, Codex or Cowork.

Prompt templates lists UI (browser) projects only, and the prompt text is written in English. The text is made in your browser and never contains a password: signing in uses the project sign-in test or the environment login. If the notes look like a password or key, the page warns you to remove it.

## API tests

Besides browser steps, a test can hold "Send an API request" and "Check the API response" steps. A request has a method, an address (a full address, or a path like /users that starts from the environment's address), query values, headers, a body (JSON, form or text) and optional sign-in (bearer token, username and password, or API key). Put tokens in secret variables such as {{API_TOKEN}}: they are hidden in every result. "Keep values from the response" saves, for example, a new id as {{itemId}} for later steps. A check can look at the status, a header, a value in the JSON body (a path like $.data.id) or the response time. "Send now" tries one request once without saving anything. A test made only of API steps runs without opening a browser. The run page shows what was sent and received, with secrets hidden and long bodies cut. Exported Playwright projects send the same requests with Playwright's request support. Cookies from browser steps are not shared with API steps in FlowTest QA runs.

## API projects

When you create a project you choose what it tests. A UI project tests web pages in a browser. An API project tests an API: it has its own suites, tests, environments and variables, and no browser steps (no recorder, pages or test step groups). Existing projects stay UI projects, and tests that mix browser and API steps keep working there.

Open an API project and you land in the API workspace: your requests in folders on the left, the request builder in the middle (method, address, query, headers, sign-in, body, values to keep, and the checks), and the answer on the right with status, time, size, headers and a JSON viewer with colors that folds. Click a value in the answer to add a check for it ("Check it exists" or "Check it equals"). Along the bottom you see the latest runs of the request.

Checks for an API response: is, is not, contains, exists, is not there, less than, greater than, matches a pattern (regular expression), has this many items, is one of (a comma-separated list), and fits a JSON Schema ("Build a schema from the last response" writes one for you). A path with a star, such as $.items[*].id, checks every item.

To run one request over many inputs, choose a data table on the request: it runs once per row and each row gets its own result. To use data from an API in a browser test, add the step "Run an API test first" to the UI test and choose a test from any API project; values that test keeps become variables for the next steps.

Reports: a run or suite run can be downloaded as JUnit XML (the "JUnit XML" link next to CSV, Excel and PDF) for CI tools.

## Import existing Playwright tests

In a UI project, open **Tests** and press **Import Playwright tests**. Choose your `.spec.ts` or `.js` files, or the whole test folder, so that page objects, fixtures, JSON data files and `playwright.config.ts` come along. Press **Show the tests** to see every test, the steps it becomes and what is missing, then choose the tests to import. Nothing is saved before you press Import. FlowTest QA reads the files as text and never runs them.

- **What comes over:** opening pages, clicks, typing, choices, checkboxes, key presses, downloads, most `expect` checks, API requests and their checks, `beforeEach` and `afterEach`, page objects, fixtures, helper functions, loops over fixed lists, simple `if` steps, and tags. Each file becomes a suite.
- **What does not:** a line without a matching step (double click, a second tab, browser messages, screenshot comparison, code run inside the page and so on) stays in the test as a note that starts with "Not imported", at the place where the step belongs. These tests get the tag `finish import`, so you can find them. Replace the note with a step, or remove it.
- **Please check:** some lines come over a little differently, for example `selectOption('red')`, because FlowTest QA chooses by the visible text. The preview lists them.
- **Values from `process.env`** become `{{variables}}`. The preview names the ones to add to your environment. Passwords typed in the code are pointed out: move them to the environment too. The import shows one box for each name, so you fill them in right there. You can also paste the text of a `.env` file and the matching boxes fill themselves. **Save all** stores every value in the environment at once, and the test then no longer warns that the value is "Not defined anywhere".
- BDD files (Given, When, Then) cannot be imported. The limits are 200 files, 3 MB and 200 tests at a time.

## Import an API description

On a project's test library, "Import an API description" reads an OpenAPI 3 or Swagger 2 file (JSON or YAML). Choose a file, paste the text, or (Owners and Admins) enter an address. You see every operation, pick the ones you want, and FlowTest QA creates a suite with one starter test for each: it sends the request with example data and checks the status and the fields the description marks as required. Import the same file again later, into the same suite, to see what changed: new operations get tests, untouched tests are updated, tests that someone edited are kept as they are, and operations that disappeared from the file are listed but never deleted.

Choose what to make. "Contract tests" also check that the whole answer fits the schema in the description, so a live API that drifts from its description fails with the field named. "Security and negative checks" make tests that send something wrong (no sign-in, a wrong token, a missing required field, a wrong type, broken JSON) and expect the API to refuse it with a 4xx status. Operations that need sign-in send {{token}} as a bearer token: add a secret variable called token to the environment.

Collections and commands: "Postman collection" imports a collection exported as v2.1 (folders become folders in the suite; scripts are not imported and are counted), and "cURL command" turns one pasted command, such as "Copy as cURL" from the browser, into a test.

## Your dashboard

The dashboard shows widgets: pass rate over time, recent runs, flaky tests, slowest tests, healed locators, failures by cause, API response times, schedules. Filter them by project, environment and period. "Customize" lets you add, remove, move and resize widgets for yourself. Owners and Admins can also "Save for everyone", which becomes the dashboard people see until they change their own; "Back to the default" drops your own layout.

## When something is blocked

Messages say what is blocked and who can change it. "Needs the QA Engineer, Admin or Owner role" means ask one of those people to change your role. If a run waits for a long time, tell your admin: the system health page shows whether the worker is running.

## Self-healing locators

When a step cannot find its element the usual way (for example a developer renamed a test id), FlowTest QA tries the step's other locators and carries on with the first one that matches exactly one element. The run page says which step was healed. Healed steps also appear under "Locators that need attention" on the project's test library; press "Use this locator first" to save the working locator as a new version. Set the behaviour per project under project settings, then Self-healing: use and report (default), report only, or off. Exported Playwright tests are not changed by healing.

## Saving values, notes and parts of text

- **Save a value from the page**: reads the text of an element (or what is typed in a field) and saves it under a name, for example `orderNumber`. Later steps use it as `{{orderNumber}}`. Every run replaces the earlier value, so a new order number never mixes with an old one. Tick "Also save it for other tests" to keep it as a project value (shown under Environments, variables) that any test can read; tick "Hide the value in results" for tokens. "Keep only a part of it" cuts out just the number or phrase you need.
- **Take a part of a text**: cuts a part out of a longer text, usually a saved value, such as the number in "Here is the order number 555". Choose the first number, the text after or before a phrase, the text between two phrases, characters from one place to another, the last few characters, or an advanced pattern. The editor shows an example result as you type. If nothing matches the test stops with a message, unless you choose to save an empty value.
- **Add a note to the report**: writes your text into the run report at that step, for example `Order created: {{orderNumber}}`. Notes and saved values appear in the report page, in CSV, Excel and PDF reports, and in the JUnit report as system-out. Exported Playwright projects add the note to the test's annotations.
