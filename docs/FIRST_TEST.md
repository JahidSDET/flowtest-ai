# Your first test in 10 minutes

This guide is for someone who has never seen FlowTest QA. You will install it, run a ready-made test, break it on purpose, fix it, and export it. You do not need to write code.

You need a computer with [Docker](https://docs.docker.com/get-docker/) running and a web browser. On Windows, follow the [Windows install guide](WINDOWS_INSTALL.md).

## 1. Install (about 5 minutes)

```bash
curl -fsSL https://raw.githubusercontent.com/jahidsdet/flowtest-ai/main/deploy/install/quick-install.sh | bash
```

When it asks for an address, press Enter. It downloads the ready-made images, makes new secret keys and starts everything. When it prints an address, open it (for a local install it is http://localhost).

If something goes wrong, see "Check that it works" in [QUICK_INSTALL.md](QUICK_INSTALL.md).

## 2. Create your account (1 minute)

The first page is the setup page. Enter your name, email and a password, and name your organization. Say **yes** to the sample project. You become the Owner.

The sample project tests a public practice website, so nothing real is touched.

## 3. Run a test (1 minute)

1. Open **Projects** and open the **Sample project**.
2. Open the test **Sign in with a valid account**.
3. Press **Run**.

The run page shows each step as it happens, with a screenshot. When it finishes you should see **Passed**. That is your first passing test.

## 4. Read the steps (1 minute)

Go back to the test and open **Steps**. Each step is a sentence, such as "Click the Login button". Nothing here is code. You can reorder, edit or delete a step, and add a check such as "the page shows Welcome".

## 5. Break it and find out why (2 minutes)

1. In the test, change the check that expects the success message to expect something else, for example `This text is not on the page`. Save.
2. Press **Run** again. The run fails.
3. Open the failed run and press **Replay step by step**. It opens on the step that failed and shows the page before and after, the element it used, and the error.

Every save is a new version. Open **Version history** and restore the earlier version to put the test back. Run it again and it passes.

## 6. Export it (1 minute)

Press **Export** on the test and download the ZIP. It is a normal Playwright project:

```bash
npm install
npx playwright install chromium
npx playwright test
```

It runs without FlowTest QA, so you are never locked in.

## 7. Next steps

- **Test your own app.** Create a project, add an environment with your app's address, then press **Record steps** and click through your app once. Passwords you type are never saved.
- **Let Claude write the tests.** Open **Integrations, Claude and Codex integration**, create a connector token and follow the steps. Then ask Claude: "Create a test that signs in to my app and checks the dashboard." (Not sure how to word it? Use **Prompt templates** in the left menu: fill in a short form, press **Copy prompt** and paste it.) Read every step and run the test once before you rely on it. See [CLAUDE_CONNECTOR.md](CLAUDE_CONNECTOR.md).
- **Get told when a test fails.** Add Slack or email alerts under **Integrations** ([ALERTS.md](ALERTS.md)).
- **Run on other browsers and phones.** Choose the browser or device next to **Run test**.
- **Learn more.** [USER_GUIDE.md](USER_GUIDE.md) covers every screen, and [EXERCISES.md](EXERCISES.md) has hands-on practice.

Stuck, or found a bug? [Open an issue](https://github.com/jahidsdet/flowtest-ai/issues/new/choose).
