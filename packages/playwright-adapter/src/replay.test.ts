import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { maskSecrets } from './mask.js';
import type { Replay } from './replay.js';
import { runTest, type RowEvent } from './run.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';
import { maskTrace } from './trace-mask.js';

describe('maskSecrets', () => {
  const secret = 'pa"ss & wörd/1';
  it.each([
    ['as typed', secret],
    ['in JSON', JSON.stringify({ secret })],
    ['in an address', encodeURIComponent(secret)],
    ['in a form body', new URLSearchParams({ secret }).toString()],
    ['in HTML', '<input value="pa&quot;ss &amp; wörd/1">'],
    ['in base64', Buffer.from(secret).toString('base64')],
  ])('hides a secret %s', (_name, text) => {
    const out = maskSecrets(text, [secret]);
    expect(out).toContain('***');
    expect(out).not.toMatch(/w(ö|%C3%B6)rd/);
  });
  it('leaves very short values alone', () => {
    expect(maskSecrets('a1 b2', ['a1'])).toBe('a1 b2');
  });
});

describe('maskTrace', () => {
  const entry = (file: string, mimeType: string) =>
    JSON.stringify({
      type: 'resource-snapshot',
      snapshot: {
        request: {
          url: 'https://shop.test/?t=topsecret',
          headers: [{ name: 'Authorization', value: 'Bearer unknown-token' }],
          cookies: [{ name: 'sid', value: 'session-1' }],
        },
        response: { content: { mimeType, _file: file } },
      },
    });
  const picture = new Uint8Array([0xff, 0xd8, 0x00, 0xfe, 0x80]);
  const zip = zipSync({
    'trace.trace': strToU8(
      [
        { type: 'before', callId: 'c1', method: 'fill', params: { value: 'topsecret' } },
        { type: 'before', callId: 'c2', method: 'screenshot', params: {} },
        { type: 'after', callId: 'c2' },
      ]
        .map((x) => JSON.stringify(x))
        .join('\n'),
    ),
    'trace.network': strToU8(
      [
        entry('resources/a.json', 'application/json'),
        entry('resources/b.css', 'text/css'),
        entry('resources/c.png', 'image/png'),
      ].join('\n'),
    ),
    'resources/a.json': strToU8('{"token":"topsecret","name":"Ann"}'),
    'resources/b.css': strToU8('body{color:red}'),
    'resources/c.png': picture,
  });
  const read = (b: Buffer) => unzipSync(b);
  const all = (f: Record<string, Uint8Array>) => Object.values(f).map(strFromU8).join('\n');

  it('hides secrets, sign-in headers and cookies in every file, and keeps pictures intact', () => {
    const out = read(maskTrace(zip, ['topsecret'], { keepBodies: true }));
    expect(all(out)).not.toMatch(/topsecret|unknown-token|session-1/);
    expect(strFromU8(out['resources/a.json']!)).toContain('Ann');
    expect([...out['resources/c.png']!]).toEqual([...picture]);
    expect(strFromU8(out['trace.trace']!)).not.toContain('screenshot');
  });

  it('keeps only what pages look like when the project keeps no response bodies', () => {
    const out = read(maskTrace(zip, [], { keepBodies: false }));
    expect(Object.keys(out).sort()).toEqual([
      'resources/b.css',
      'resources/c.png',
      'trace.network',
      'trace.trace',
    ]);
    expect(all(out)).not.toContain('a.json');
  });

  it('refuses a file it cannot read, so that it is never stored unmasked', () => {
    expect(() => maskTrace(strToU8('not a zip'), [], { keepBodies: true })).toThrow();
  });
});

describe.skipIf(noBrowser).each(testBrowsers)('replay of a pass (real browser): %s', (browser) => {
  const SECRET = 'S3cret & "quoted"';
  const server = createServer((req, res) => {
    if (req.url === '/api/me') {
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=cookie-value' });
      return res.end('{"name":"response-body-text"}');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(
      `<title>Form</title><label>Code <input id="code"></label><div style="height:2000px"></div>
       <button onclick="fetch('/api/me?c='+encodeURIComponent(code.value));out.textContent='Saved'">Save</button><p id="out"></p>`,
    );
  });
  let baseUrl = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(() => void server.close());

  const label = (value: string) => ({ locators: [{ kind: 'label', value }] });
  const css = (value: string) => ({ locators: [{ kind: 'css', value }] });
  const steps = (wanted: string) => [
    { id: '1', type: 'navigate', url: '/' },
    { id: '2', type: 'useStepGroup', stepGroupId: 'g' },
    { id: '3', type: 'click', target: css('button') },
    { id: '4', type: 'waitFor', milliseconds: 200 },
    { id: '5', type: 'assertText', target: css('#out'), text: wanted, match: 'equals' },
  ];
  const run = async (wanted: string, over: object = {}) => {
    const rows: RowEvent[] = [];
    await runTest(
      {
        test: {
          name: 'x',
          definition: { schemaVersion: 1, steps: steps(wanted) },
          dataTable: null,
        },
        baseUrl,
        variables: { CODE: SECRET },
        secretValues: [SECRET],
        stepGroups: [
          {
            id: 'g',
            name: 'Fill in',
            steps: [{ id: 'g1', type: 'fill', target: label('Code'), value: '{{CODE}}' }],
          },
        ],
        browser,
        // Only the check for "Done" runs into this. Longer than a slow machine needs for one Firefox step.
        stepTimeoutMs: wanted === 'Done' ? 3000 : 10_000,
        deadline: Date.now() + 60_000,
        executablePath,
        ...over,
      } as never,
      {
        stepFinished: async () => undefined,
        rowFinished: async (e) => void rows.push(e),
        isCancelled: async () => false,
      },
    );
    return rows[0]!;
  };

  it('keeps every step of a failed pass, with pictures, the element and the requests', async () => {
    const row = await run('Done');
    const replay = JSON.parse(row.replay!.toString()) as Replay;
    expect(replay.frames.map((f) => [f.position, f.depth, f.status])).toEqual([
      [0, 0, 'PASSED'],
      [1, 0, 'PASSED'],
      [1, 1, 'PASSED'],
      [2, 0, 'PASSED'],
      [3, 0, 'PASSED'],
      [4, 0, 'FAILED'],
    ]);
    expect(replay.frames.every((f) => f.after !== undefined && f.endMs >= f.startMs)).toBe(true);
    expect(replay.frames.at(-1)!.error).toContain('Done');
    // The field was in the window; the button had to be scrolled to first.
    expect(replay.frames[2]!.box?.on).toBe('before');
    expect(replay.frames[3]!.box?.on).toBe('after');
    const jpeg = Buffer.from(replay.pictures[0]!, 'base64');
    expect(jpeg.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(replay.requests.find((r) => r.type === 'fetch')).toMatchObject({
      method: 'GET',
      status: 200,
    });
  });

  it('holds no secret, cookie or response body, in the replay or in the trace', async () => {
    const row = await run('Done', { storeApiBodies: false });
    const files = Object.values(unzipSync(row.trace!)).map(strFromU8).join('\n');
    expect(files).toContain('"method":"fill"');
    for (const text of [row.replay!.toString(), files]) {
      expect(text).toContain('***');
      expect(text).not.toMatch(/S3cret|cookie-value|response-body-text/);
    }
  });

  it('is kept only when the trace is', async () => {
    const passed = await run('Saved');
    expect(passed).toMatchObject({ status: 'PASSED' });
    expect(passed.replay).toBeUndefined();
    expect((await run('Saved', { trace: 'always' })).replay).toBeDefined();
    expect((await run('Done', { trace: 'off' })).replay).toBeUndefined();
  }, 30_000);
});
