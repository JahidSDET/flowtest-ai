import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrisma, type PrismaClient } from '@flowtest/db';
import { LocalDiskStorage, SecretBox, liveToken } from '@flowtest/server-kit';
import { loadEnv } from '../src/config.js';
import type { Deps } from '../src/execute.js';
import { LiveError, LiveRecorder, type LiveEvent } from '../src/live.js';
import { createLiveServer } from '../src/live-server.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();
const ready = hasDb && existsSync(executablePath);

const PAGE = `<!doctype html><title>Demo shop</title><body style="margin:0">
<button id="go" style="position:absolute;left:100px;top:100px;width:120px;height:40px">Add to cart</button>
<label for="name" style="position:absolute;left:100px;top:170px">Name</label>
<input id="name" style="position:absolute;left:100px;top:200px;width:200px;height:30px" />
<input id="pw" type="password" aria-label="Secret word" style="position:absolute;left:100px;top:260px;width:200px;height:30px" />
</body>`;

const until = async (cond: () => boolean | Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timed out waiting');
};

describe.skipIf(!ready)('in-app recorder (needs DATABASE_URL and a browser)', () => {
  const site = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
  });
  let prisma: PrismaClient;
  let deps: Deps;
  let dir: string;
  let url = '';
  let live: LiveRecorder;
  const inject = readFileSync(
    createRequire(import.meta.url).resolve('@flowtest/recorder-core/inject.js'),
    'utf8',
  );

  beforeAll(async () => {
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    dir = mkdtempSync(path.join(tmpdir(), 'ft-live-'));
    prisma = createPrisma();
    deps = {
      prisma,
      storage: new LocalDiskStorage(dir),
      secrets: SecretBox.fromEnv({ NODE_ENV: 'test' }),
      env: loadEnv({
        DATABASE_URL: process.env.DATABASE_URL,
        FLOWTEST_BROWSER_PATH: executablePath,
        LIVE_MAX_SESSIONS: '1',
        LIVE_IDLE_MINUTES: '1',
      }),
      log: { info: () => undefined, error: () => undefined },
    };
    live = new LiveRecorder(deps, inject);
  });
  afterAll(async () => {
    await live.closeAll();
    site.close();
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "Organization","Project" CASCADE');
  });

  async function newRecording() {
    const org = await prisma.organization.create({
      data: { name: 'Acme', slug: `acme-${Math.random().toString(36).slice(2)}` },
    });
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Shop' } });
    return prisma.recording.create({
      data: { projectId: project.id, userId: 'u1', name: 'Try it', startUrl: url },
    });
  }

  it('records clicks and typing from the streamed browser into the recording, then closes', async () => {
    const rec = await newRecording();
    const size = await live.open(rec.id, 'laptop');
    expect(size).toEqual({ width: 1440, height: 900 });

    const events: LiveEvent[] = [];
    const off = live.subscribe(rec.id, (e) => events.push(e));
    await until(() => events.some((e) => e.event === 'frame'));
    expect(events.some((e) => e.event === 'info')).toBe(true);

    await live.input(rec.id, { kind: 'click', x: 150, y: 120 });
    await until(() => (events.findLast((e) => e.event === 'steps')?.data as unknown[]).length >= 2);
    await live.input(rec.id, { kind: 'click', x: 150, y: 215 });
    await live.input(rec.id, { kind: 'type', text: 'Ada' });
    await live.input(rec.id, { kind: 'click', x: 150, y: 275 });
    await live.input(rec.id, { kind: 'type', text: 'hunter2' });
    await live.input(rec.id, { kind: 'key', key: 'Enter' });
    await until(
      async () => (await prisma.recordingEvent.count({ where: { recordingId: rec.id } })) >= 5,
    );

    const rows = await prisma.recordingEvent.findMany({
      where: { recordingId: rec.id },
      orderBy: { seq: 'asc' },
    });
    const steps = rows.map((r) => r.step as { type: string; value?: string; url?: string });
    expect(steps[0]).toMatchObject({ type: 'navigate', url });
    expect(steps[1]).toMatchObject({ type: 'click' });
    const fills = steps.filter((s) => s.type === 'fill');
    expect(fills.map((f) => f.value)).toContain('Ada');
    // A password is never stored; the step keeps a placeholder.
    expect(JSON.stringify(rows)).not.toContain('hunter2');
    expect(fills.map((f) => f.value)).toContain('{{password}}');
    expect((await prisma.recording.findUniqueOrThrow({ where: { id: rec.id } })).lastSeq).toBe(
      rows.length,
    );
    // The click has a screenshot, like a step recorded by the extension.
    await until(async () => (await prisma.artifact.count({ where: { recordingId: rec.id } })) >= 1);

    // Undo removes the last step the same way the extension does.
    await live.input(rec.id, { kind: 'undo' });
    await until(
      async () =>
        (await prisma.recordingEvent.count({ where: { recordingId: rec.id, op: 'undo' } })) === 1,
    );

    // Only one recorder browser fits (LIVE_MAX_SESSIONS=1), and a second one says so.
    const second = await newRecording();
    await expect(live.open(second.id, 'laptop')).rejects.toMatchObject({ status: 429 });

    await live.close(rec.id, 'done');
    off();
    expect(events.at(-1)).toMatchObject({ event: 'closed' });
    await expect(live.input(rec.id, { kind: 'reload' })).rejects.toBeInstanceOf(LiveError);
  }, 60_000);

  it('closes idle recorders and ones whose recording ended', async () => {
    const rec = await newRecording();
    await live.open(rec.id, 'mobile');
    await live.sweep(Date.now() + 2 * 60_000); // longer than LIVE_IDLE_MINUTES
    expect(live.has(rec.id)).toBe(false);

    const again = await newRecording();
    await live.open(again.id, 'mobile');
    await prisma.recording.update({ where: { id: again.id }, data: { status: 'DISCARDED' } });
    await live.sweep();
    expect(live.has(again.id)).toBe(false);
  }, 60_000);

  it('only lets the API in, and refuses sites outside the allowed list', async () => {
    const server = createLiveServer(live, liveToken('key'));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      expect((await fetch(`${base}/sessions`, { method: 'POST', body: '{}' })).status).toBe(401);
      const wrong = await fetch(`${base}/sessions`, {
        method: 'POST',
        body: '{}',
        headers: { 'x-flowtest-live': liveToken('other') },
      });
      expect(wrong.status).toBe(401);
      const ok = await fetch(`${base}/sessions`, {
        method: 'POST',
        body: JSON.stringify({ viewport: 'laptop' }),
        headers: { 'x-flowtest-live': liveToken('key') },
      });
      expect(ok.status).toBe(400); // no recording id
      const gone = await fetch(`${base}/sessions/nope/stream`, {
        headers: { 'x-flowtest-live': liveToken('key') },
      });
      expect(gone.status).toBe(404);
    } finally {
      server.close();
    }

    const strict = new LiveRecorder(
      { ...deps, env: { ...deps.env, LIVE_ALLOWED_HOSTS: ['example.com'] } },
      inject,
    );
    const rec = await newRecording();
    await expect(strict.open(rec.id, 'laptop')).rejects.toMatchObject({ status: 502 });
    expect(strict.count).toBe(0);
  }, 60_000);
});
