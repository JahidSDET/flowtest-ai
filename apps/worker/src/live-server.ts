import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { LiveInputSchema, StartLiveRecordingSchema } from '@flowtest/contracts';
import { sameToken } from '@flowtest/server-kit';
import { LiveError, type LiveRecorder } from './live.js';

/** Looks at a page for the AI test writer. Provided by main.ts so this file stays free of Playwright. */
export type InspectFn = (url: string) => Promise<unknown>;
/** Sends one API request from the worker's network and answers with what was sent and received. */
export type SendApiFn = (input: unknown) => Promise<unknown>;

const MAX_BODY = 8 * 1024;

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new LiveError('That request is too large.', 400);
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
  inspect?: InspectFn,
  sendApi?: SendApiFn,
): Server {
  return createServer((req, res) => {
    void (async () => {
      try {
        if (!sameToken(req.headers['x-flowtest-live'] as string | undefined, token)) {
          return send(res, 401, { error: 'Not allowed.' });
        }
        const url = new URL(req.url ?? '/', 'http://worker');
        const parts = url.pathname.split('/').filter(Boolean); // sessions[/:id[/stream|input]]
        if (parts[0] === 'inspect' && req.method === 'POST' && inspect) {
          const input = (await body(req)) as { url?: unknown };
          if (typeof input.url !== 'string') throw new LiveError('Send the page address.', 400);
          try {
            return send(res, 200, await inspect(input.url));
          } catch (e) {
            throw new LiveError(
              e instanceof Error
                ? e.message.split('\n')[0]!.slice(0, 300)
                : 'The page could not be opened.',
              400,
            );
          }
        }
        if (parts[0] === 'api-send' && req.method === 'POST' && sendApi)
          return send(res, 200, await sendApi(await body(req)));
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
        if (e instanceof LiveError) return send(res, e.status, { error: e.message });
        return send(res, 500, { error: 'The recorder had a problem. Try again.' });
      }
    })();
  });
}
