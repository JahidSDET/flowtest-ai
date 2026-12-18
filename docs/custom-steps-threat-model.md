# Custom steps and checks: threat model

Runs > **Create steps and checks** lets a project Owner or Admin write small pieces of JavaScript that
every test in the project can then use. This is the only place where FlowTest runs code a person wrote,
so it is written down here.

## What runs where

- The code is stored only in `CustomItemVersion`. A test holds a pointer (`itemId` + `version`), never code.
  Saving a test is refused unless every pointer names a **published** version in the same project, so a QA
  Engineer (or Claude through the connector) cannot add code by editing a test.
- Only Owners and Admins (`custom.manage`) can create, change, test or publish code. Everyone with
  `content.read` can see what exists. The connector can list published items but not write them.
- The code runs only in the **worker**, never in the API process and never in anyone's browser.

## Gates before code can be used

1. **Template.** New items start from a template; the person edits the body of a function.
2. **Syntax and names.** The API compiles the code without running it (V8 syntax errors with the line number
   in the person's own code) and scans it for names the sandbox does not offer (`require`, `import`, `process`,
   `eval`, `Function`, `constructor`, `fetch`, timers, ...). The scan is a helper for clear errors, **not** the
   security boundary: `a['constr'+'uctor']` gets past a text scan.
3. **Try it.** "Test this step" runs the saved draft once in the worker on a sample page. A good run records a
   hash of the exact inputs and code; **Add** (publish) is refused unless that hash matches the draft. Any
   edit withdraws the good run. This is enforced on the server, not only in the button.
4. **Published versions are immutable.** Later edits make a new draft. Existing tests keep running the version
   they point at until someone presses "Use version N".

## The sandbox (the real boundary)

Each execution starts a **separate Node process** (`node --permission --max-old-space-size=96 -e <runner>`):

- Node's permission model denies file system access, child processes and worker threads.
- It starts with an **empty environment** (no `DATABASE_URL`, no keys, no tokens).
- Inside it, the code runs in a `vm` context created with **code generation from strings switched off**
  (no `eval`, no `new Function`, no `AsyncFunction`) and no globals except what the bootstrap builds.
- The page is never handed over. `page` and locators are small objects that send **JSON messages** to the
  worker over stdio. The worker rebuilds each call from an allow-list (about 40 methods), checks every
  argument's type and passes only text, numbers and booleans back. Results come back as JSON strings, so no
  host object (and no host `Function`) is reachable from the code.
- Limits: 30 seconds per step (the process is killed with SIGKILL), 96 MB memory, 1500 page calls, output
  and log sizes capped, at most 2 "Test this step" runs at once per worker.
- Navigation uses the same address policy as normal steps (`checkUrl`, the worker's private-address rules).
- The code receives only its `inputs` (the step's values, after `{{variables}}` are filled in). It cannot read
  other variables or secrets. It can save values with `setVariable()`; these appear in the run report, and
  values that match a secret are masked like everywhere else.

## What this does not defend against

- A malicious Owner/Admin can still write code that clicks through the tested site in harmful ways: that is
  the same power as writing any test. They cannot read the server, files, other tenants' data or secrets.
- A Node or V8 sandbox escape. The extra layers (separate process, permission model, empty environment,
  no network tools in the context) exist so that an escape would still find nothing to read. Keep Node
  updated (Renovate does). The worker image currently runs as root inside its container; moving it to an
  unprivileged user is a worthwhile follow-up (Chromium's sandbox needs a small change for that).
- The sample page for "Test this step" is chosen by the person; the worker's address policy applies.

## Tests

`packages/playwright-adapter/src/sandbox.test.ts` runs hostile examples (process, constructor escapes,
`Function`, `AsyncFunction`, infinite loops, memory bombs, huge output, prototype tricks, `import()`) and
checks that each one fails without reaching the host. Add a case there for every new escape idea.
