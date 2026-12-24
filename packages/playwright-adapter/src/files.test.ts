import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StepSchema, uploadMimeType } from '@flowtest/test-format';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTest, type RunHooks, type StepEvent } from './run.js';
import { stepCode } from './steps.js';
import { executablePath, noBrowser, testBrowsers } from './test-browsers.js';

const PAGE = `<!doctype html><title>Files</title>
<label for="f">Upload your CV</label><input id="f" type="file" onchange="
 const f=this.files[0]; f.text().then(t=>{document.getElementById('out').textContent=f.name+'|'+f.type+'|'+t})">
<p id="out"></p>
<a href="/report.pdf" download>Get report</a>
<a href="/tiny.csv" download>Get tiny</a>
<a href="/plain.csv">Get plain</a>
<a href="/shown.csv">Get shown</a>`;

describe('upload and download steps', () => {
  const label = (value: string) => ({ locators: [{ kind: 'label' as const, value }] });
  const link = (name: string) => ({ locators: [{ kind: 'role' as const, value: 'link', name }] });

  it('accepts and refuses file names', () => {
    const ok = StepSchema.safeParse({
      id: 'u',
      type: 'uploadFile',
      target: label('x'),
      file: { name: 'a.csv', content: 'a,b' },
    });
    expect(ok.success).toBe(true);
    const bad = StepSchema.safeParse({
      id: 'u',
      type: 'uploadFile',
      target: label('x'),
      file: { name: '../a.csv', content: '' },
    });
    expect(bad.success).toBe(false);
    expect(uploadMimeType({ name: 'x.CSV' })).toBe('text/csv');
    expect(uploadMimeType({ name: 'x.bin' })).toBe('application/octet-stream');
  });

  it('exports Playwright code', () => {
    const ctx = { groupFn: () => undefined, groupName: () => undefined };
    const up = StepSchema.parse({
      id: 'u',
      type: 'uploadFile',
      target: label('Upload your CV'),
      file: { name: 'cv.txt', content: 'Hi {{name}}' },
    });
    expect(stepCode(up, ctx).join('\n')).toContain("setInputFiles({ name: 'cv.txt'");
    const down = StepSchema.parse({
      id: 'd',
      type: 'downloadFile',
      target: link('Get report'),
      fileName: 'report',
      extension: 'pdf',
      minBytes: 10,
      saveName: 'got',
    });
    const code = stepCode(down, ctx).join('\n');
    expect(code).toContain("page.waitForEvent('download')");
    expect(code).toContain('toBeGreaterThanOrEqual(10)');
    expect(code).toContain('vars.got = downloadName;');
  });

  describe.skipIf(noBrowser).each(testBrowsers)('real browser: %s', (browser) => {
    const server = createServer((req, res) => {
      if (req.url === '/report.pdf') {
        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="report-2026.pdf"',
        });
        res.end(Buffer.alloc(2000, 1));
      } else if (req.url === '/tiny.csv') {
        res.writeHead(200, {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="tiny.csv"',
        });
        res.end('a');
      } else if (req.url === '/plain.csv') {
        // No download attribute on the link: WebKit opens this instead of downloading it.
        res.writeHead(200, {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="plain-2026.csv"',
        });
        res.end('a,b\n1,2\n');
      } else if (req.url === '/shown.csv') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('a,b\n1,2\n');
      } else {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(PAGE);
      }
    });
    let baseUrl = '';
    beforeAll(async () => {
      await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => void server.close());

    async function run(steps: object[]) {
      const events: StepEvent[] = [];
      const hooks: RunHooks = {
        stepFinished: async (e) => void events.push(e),
        rowFinished: async () => undefined,
        isCancelled: async () => false,
      };
      const out = await runTest(
        {
          test: {
            id: 't',
            name: 'files',
            version: 1,
            definition: {
              schemaVersion: 5,
              steps: [{ id: 'n', type: 'navigate', url: '{{baseUrl}}/' }, ...steps].map((x) =>
                StepSchema.parse(x),
              ),
            },
            dataTable: null,
          },
          baseUrl,
          variables: {},
          secretValues: [],
          stepGroups: [],
          browser,
          stepTimeoutMs: 3000,
          deadline: Date.now() + 60_000,
          executablePath,
        },
        hooks,
      );
      return { out, events };
    }

    it('uploads a file the page can read', async () => {
      const { out } = await run([
        {
          id: 'u',
          type: 'uploadFile',
          target: label('Upload your CV'),
          file: { name: 'cv.csv', content: 'a,b', encoding: 'text' },
        },
        {
          id: 'a',
          type: 'assertText',
          target: { locators: [{ kind: 'css', value: '#out' }] },
          text: 'cv.csv|text/csv|a,b',
          match: 'equals',
        },
      ]);
      expect(out.status).toBe('PASSED');
    });

    it('downloads a file and checks name, type and size', async () => {
      const { out } = await run([
        {
          id: 'd',
          type: 'downloadFile',
          target: link('Get report'),
          fileName: 'report',
          fileNameMatch: 'contains',
          extension: 'pdf',
          minBytes: 1000,
          maxBytes: 5000,
          saveName: 'got',
        },
      ]);
      expect(out.status).toBe('PASSED');
    });

    it('downloads an attachment that the browser could show on its own', async () => {
      const { out, events } = await run([
        {
          id: 'd',
          type: 'downloadFile',
          target: link('Get plain'),
          fileName: 'plain-2026.csv',
          fileNameMatch: 'equals',
          extension: 'csv',
          minBytes: 5,
          saveName: 'got',
        },
      ]);
      expect(events.find((e) => e.status === 'FAILED')?.error).toBeUndefined();
      expect(out.status).toBe('PASSED');
    });

    it('still says nothing was downloaded when the page only shows a file', async () => {
      const { out, events } = await run([
        { id: 'd', type: 'downloadFile', target: link('Get shown') },
      ]);
      expect(out.status).toBe('FAILED');
      expect(events.find((e) => e.status === 'FAILED')?.error).toContain('No file was downloaded');
    });

    it('fails with a plain message when the file is too small', async () => {
      const { out, events } = await run([
        { id: 'd', type: 'downloadFile', target: link('Get tiny'), minBytes: 100 },
      ]);
      expect(out.status).toBe('FAILED');
      expect(events.find((e) => e.status === 'FAILED')?.error).toContain('smaller than');
    });
  });
});
