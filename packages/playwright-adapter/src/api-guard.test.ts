import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendApiRequest } from './api.js';
import type { ApiRequestStep } from '@flowtest/test-format';

let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/redirect-out') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
      return res.end();
    }
    if (req.url === '/redirect-ok') {
      res.writeHead(302, { location: '/final' });
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ path: req.url }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const step = (url: string): ApiRequestStep =>
  ({
    id: 's',
    type: 'apiRequest',
    method: 'GET',
    url,
    query: [],
    headers: [],
    assertions: [],
    save: [],
  }) as unknown as ApiRequestStep;
const opts = (checkUrl?: (u: string) => Promise<string | null>) => ({
  baseUrl: base,
  variables: {},
  secrets: [],
  timeoutMs: 5000,
  ...(checkUrl ? { checkUrl } : {}),
});
const refuseMetadata = async (u: string) => (u.includes('169.254.') ? 'blocked: metadata' : null);

describe('API step address policy', () => {
  it('follows redirects that stay allowed', async () => {
    const ex = await sendApiRequest(step('/redirect-ok'), opts(refuseMetadata));
    expect(ex.status).toBe(200);
    expect(ex.bodyText).toContain('/final');
  });
  it('refuses a redirect to a blocked address instead of following it', async () => {
    await expect(sendApiRequest(step('/redirect-out'), opts(refuseMetadata))).rejects.toThrow(
      /blocked: metadata/,
    );
  });
  it('refuses a blocked address in the first request', async () => {
    await expect(
      sendApiRequest(step('http://169.254.169.254/x'), opts(refuseMetadata)),
    ).rejects.toThrow(/blocked/);
  });
  it('still works with no policy', async () => {
    expect((await sendApiRequest(step('/ok'), opts())).status).toBe(200);
  });
});
