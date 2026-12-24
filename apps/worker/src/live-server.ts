import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { LiveInputSchema, StartLiveRecordingSchema } from '@flowtest/contracts';
import { sameToken } from '@flowtest/server-kit';
import { LiveError, type LiveRecorder } from './live.js';
import { WatchError, type RunWatcher } from './watch.js';

/** Sends one API request from the worker's network and answers with what was sent and received. */
type SendApiFn = (input: unknown) => Promise<unknown>;

const MAX_BODY = 8 * 1024;
/** Custom code can be 8000 characters long, so its test run may send a bigger body. */
const MAX_CODE_BODY = 64 * 1024;

async function body(req: IncomingMessage, limit = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new LiveError('That request is too large.', 400);
    chunks.push(c as Buffer);
  }
  try {
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  } catch {
    throw new LiveError('That request was not valid JSON.', 400);
  }
}

const send = (res: ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
};

/**
 * The worker's private HTTP side: the API calls it to open a recorder browser, send clicks and typing,
 * and watch the pictures. It is never published to the internet; every call carries a shared token.
 */
export function createLiveServer(
  live: LiveRecorder,
  token: string,
  sendApi?: SendApiFn,
  lookAtPage?: (input: unknown) => Promise<unknown>,
  tryCustom?: (input: unknown) => Promise<unknown>,
  watcher?: RunWatcher,
): Server {
  return createServer((req, res) => {
    void (async () => {
      try {
        if (!sameToken(req.headers['x-flowtest-live'] as string | undefined, token)) {
          return send(res, 401, { error: 'Not allowed.' });
        }
        const url = new URL(req.url ?? '/', 'http://worker');
        const parts = url.pathname.split('/').filter(Boolean); // sessions[/:id[/stream|input]]
        if (parts[0] === 'api-send' && req.method === 'POST' && sendApi)
          return send(res, 200, await sendApi(await body(req)));
        if (parts[0] === 'look' && req.method === 'POST' && lookAtPage)
          return send(res, 200, await lookAtPage(await body(req)));
        if (parts[0] === 'try-custom' && req.method === 'POST' && tryCustom)
          return send(res, 200, await tryCustom(await body(req, MAX_CODE_BODY)));
        if (parts[0] === 'watch' && parts[1] && parts[2] === 'stream' && req.method === 'GET') {
          if (!watcher) throw new WatchError('Watching live is not available.', 503);
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
          });
          const write = (event: string, data: unknown) =>
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          const off = watcher.subscribe(parts[1], (e) => {
            write(e.event, e.data);
            if (e.event === 'closed') res.end();
          });
          const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
          req.on('close', () => {
            clearInterval(beat);
            off();
          });
          return;
        }
        if (parts[0] !== 'sessions') return send(res, 404, { error: 'Not found.' });
        const id = parts[1];

        if (req.method === 'POST' && !id) {
          const input = (await body(req)) as { recordingId?: string };
          const parsed = StartLiveRecordingSchema.pick({ viewport: true }).safeParse(input);
          if (!input.recordingId || !parsed.success) {
            throw new LiveError('Send a recordingId and a screen size.', 400);
          }
          const size = await live.open(input.recordingId, parsed.data.viewport);
          return send(res, 201, size);
        }
        if (!id) return send(res, 404, { error: 'Not found.' });

        if (req.method === 'GET' && parts[2] === 'stream') {
          if (!live.has(id)) {
            throw new LiveError(
              'This recorder browser is closed. Save what you recorded, or start again.',
              404,
            );
          }
          res.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
          });
          const write = (event: string, data: unknown) =>
            res.write(
              `event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`,
            );
          const off = live.subscribe(id, (e) => {
            write(e.event, e.data);
            if (e.event === 'closed') res.end();
          });
          const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
          req.on('close', () => {
            clearInterval(beat);
            off();
          });
          return;
        }
        if (req.method === 'POST' && parts[2] === 'input') {
          const parsed = LiveInputSchema.safeParse(await body(req));
          if (!parsed.success) throw new LiveError('That input was not understood.', 400);
          await live.input(id, parsed.data);
          return send(res, 200, { ok: true });
        }
        if (req.method === 'DELETE' && !parts[2]) {
          await live.close(id, 'The recording ended.');
          return send(res, 200, { ok: true });
        }
        return send(res, 404, { error: 'Not found.' });
      } catch (e) {
        if (e instanceof WatchError) return send(res, e.status, { error: e.message });
        if (e instanceof LiveError) return send(res, e.status, { error: e.message });
        return send(res, 500, { error: 'The recorder had a problem. Try again.' });
      }
    })();
  });
}
