import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { chromium } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDemoServer } from '../demo/server.mjs';
import { inspectPage } from './inspect.js';

const executablePath = process.env.FLOWTEST_BROWSER_PATH ?? chromium.executablePath();

describe.skipIf(!existsSync(executablePath))('inspectPage (real browser)', () => {
  const server = createDemoServer();
  let base = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  it('lists the visible controls by name, with no typed values', async () => {
    const look = await inspectPage({ url: `${base}/login`, executablePath });
    const names = look.controls.map((c) => `${c.role}:${c.name}`);
    expect(names).toContain('button:Sign in');
    expect(names.some((n) => n.startsWith('textbox:Email'))).toBe(true);
    const password = look.controls.find((c) => c.name.startsWith('Password'));
    expect(password?.type).toBe('password');
    expect(JSON.stringify(look)).not.toMatch(/demo-pass/);
  });

  it('refuses sites outside the allowed list and non-web addresses', async () => {
    await expect(
      inspectPage({ url: `${base}/login`, allowedHosts: ['example.com'], executablePath }),
    ).rejects.toThrow(/allowed sites/);
    await expect(inspectPage({ url: 'file:///etc/passwd', executablePath })).rejects.toThrow(
      /http/,
    );
  });
});
