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
