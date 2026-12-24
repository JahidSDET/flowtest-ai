# ADR 008: In-app recorder

## Decision

The worker opens a Chromium browser (Playwright, through `packages/playwright-adapter/src/live.ts`) and the API streams it to the web app. The person clicks on a picture of the page; clicks, typing and scrolling go back as input.

- **Same pipeline as the extension.** The page script is the same capture code (`packages/recorder-core`, moved out of the extension). Steps are stored as `RecordingEvent` rows and screenshots as `Artifact` rows, so `finishRecording` and `discardRecording` work unchanged.
- **Transport.** The worker listens on a private port (`LIVE_PORT`, default 4100) that is never published. The API proxies a Server-Sent Events stream (base64 JPEG frames from the Chrome screencast, at most about 10 a second) and forwards input as POSTs. SSE rather than WebSocket keeps Caddy, auth and the browser client unchanged.
- **Auth.** The browser only talks to the API, which checks the recording belongs to the signed-in person. API and worker share a token derived from `ENCRYPTION_KEY` (`liveToken`), so no second secret is needed.
- **Limits.** `LIVE_MAX_SESSIONS` browsers per worker, closed after `LIVE_IDLE_MINUTES` without input, `LIVE_MAX_MINUTES` in total, two minutes with nobody watching, or when the recording is saved or discarded. Steps recorded so far always stay saved.
- **Network scope.** The browser runs on the worker's network, so it can open anything the worker can reach. `LIVE_ALLOWED_HOSTS` restricts it for installs that need that.
- **Passwords** are never stored: capture replaces them with `{{password}}`, as in the extension.

## Not done

Firefox and WebKit recording, file uploads and downloads, clipboard paste, multiple tabs (links that open a tab load in the same page).

## Watch live (runs)

A queued or running UI test can be watched in the app: `GET /api/v1/runs/{runId}/watch` (same SSE path as the recorder, through the worker's private port). The worker (`apps/worker/src/watch.ts`) starts a Chromium screencast of the run's page only while someone watches, so unwatched runs cost nothing. Chromium and Edge only; other browsers show a message. Look only: no input goes back. Anyone who can read the run can watch, and anything on the page (including typed text) is visible, so it follows the run's access rules. `WATCH_LIVE=off` hides it; `WATCH_MAX_VIEWERS` (default 4) protects small servers. Users pick it with "Watch it live while it runs" when starting a run, or the "Watch live" button on a running run.
