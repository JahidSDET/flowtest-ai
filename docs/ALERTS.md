# Run alerts (Slack and email)

FlowTest Genius tells your team when a test or suite starts failing and when it passes again. Set it up under **Integrations > Slack integration** or **Integrations > Email integration** (in the left menu).

## What you get

- One **failed** message when a test or suite starts failing. While it keeps failing you hear nothing more, unless you pick a reminder (after 1, 6 or 24 hours).
- One **passing again** message when it recovers ("Failed before: 3 times in a row"). Turn it off per alert if you don't want it.
- Every message has the project, test or suite, environment, counts for a suite, the first failed step in plain words, how long it took and an **Open report** button or link.
- Cancelled runs say nothing and don't change the state.
- "Only tell me about failures" off means you also get a message for every pass.

## What to watch

The whole project, or only the suites and tests you pick. A suite alert gets the suite summary. A test alert also hears about its test when a suite ran it.

## Slack in five steps

1. In Slack, open https://api.slack.com/apps and choose **Create New App > From scratch**.
2. Open **Incoming Webhooks** and switch it on.
3. Choose **Add New Webhook to Workspace** and pick the channel.
4. Copy the webhook address (it starts with `https://hooks.slack.com/services/`).
5. In FlowTest Genius add an alert, choose **Web address (webhook)** with **Slack-style text**, paste the address, then press **Send a test**.

The address works like a password. FlowTest Genius stores it encrypted and shows only its last four characters afterwards. To change it, delete the alert and add it again.

## Email

Email needs a mail server for the install (`SMTP_URL` and `SMTP_FROM`, see the Admin guide). Enter one or more addresses separated by commas. Without a mail server, FlowTest Genius says so on the page and the test button explains what to set.

## Other tools

Choose **JSON (for your own tool)** to get the same facts as data. Add a signing secret and check the `X-FlowTest-Signature` header (HMAC-SHA256 of the body) to know a message is real.

## Safety

- Web addresses go through the install's address policy (`BLOCK_PRIVATE_TARGETS`, `TARGET_ALLOW_HOSTS`); redirects are not followed.
- Web addresses and signing secrets are encrypted with the install key and covered by key rotation.
- A message that cannot be sent never fails a test run. The alert shows "Last attempt failed" with the reason.
- Text from tests and sites is escaped in Slack and email messages. No secret values or step contents are sent.
