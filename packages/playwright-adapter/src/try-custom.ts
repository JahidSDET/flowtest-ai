import { chromium } from '@playwright/test';
import { launchGuarded } from './guarded-browser.js';
import { withInputDefaults, type CustomInput } from '@flowtest/test-format';
import { hostAllowed } from './live.js';
import { checkCustomCode, createPageHost, runInSandbox, type SandboxResult } from './sandbox.js';

export class TryCustomError extends Error {}

export type TryCustomOptions = {
  url: string;
  code: string;
  inputs: Record<string, string>;
  inputDefs: CustomInput[];
  viewport?: { width: number; height: number };
  testIdAttribute?: string;
  executablePath?: string;
  headless?: boolean;
  allowedHosts?: string[];
  /** Called for every page address the browser is about to open. Return false to block it. */
  checkUrl?: (url: string) => Promise<boolean>;
  timeoutMs?: number;
};

/**
 * "Test this step": opens the sample page in a fresh private browser, runs the code once in the
 * sandbox and closes everything. Nothing is kept. Returns what the code did, never throws for a failing step.
 */
export async function tryCustomCode(opts: TryCustomOptions): Promise<SandboxResult> {
  if (!/^https?:\/\//i.test(opts.url))
    throw new TryCustomError('Enter a full web address that starts with http:// or https://.');
  if (!hostAllowed(opts.url, opts.allowedHosts))
    throw new TryCustomError(
      'This install only lets Claude open its allowed sites. Ask an admin to add this one.',
    );
  const problems = checkCustomCode(opts.code);
  if (problems.length)
    throw new TryCustomError(
      `Fix the code first: ${problems.map((p) => (p.line ? `line ${String(p.line)}: ` : '') + p.message).join(' ')}`,
    );
  const timeout = opts.timeoutMs ?? 15_000;
  const checkUrl = opts.checkUrl;
  let refused = false;
  const browser = await launchGuarded(
    chromium,
    {
      headless: opts.headless ?? true,
      ...(opts.executablePath ? { executablePath: opts.executablePath } : {}),
    },
    checkUrl && (async (u) => ((await checkUrl(u)) ? null : 'That address is not allowed.')),
    () => (refused = true),
  ).catch(() => {
    throw new TryCustomError(
      'The browser could not start on the worker. Check the system health page.',
    );
  });
  try {
    const context = await browser.newContext({
      viewport: opts.viewport ?? { width: 1280, height: 720 },
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    const allowed = async (url: string) =>
      hostAllowed(url, opts.allowedHosts) && (opts.checkUrl ? await opts.checkUrl(url) : true);
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && !(await allowed(req.url())))
        return route.abort('blockedbyclient');
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    try {
      await page.goto(opts.url, { waitUntil: 'load', timeout });
    } catch (e) {
      const m = (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';
      throw new TryCustomError(
        refused || /blockedbyclient/i.test(m)
          ? 'That address is not allowed from this install (private or blocked address).'
          : `The sample page could not be opened: ${m}`,
      );
    }
    return await runInSandbox({
      code: opts.code,
      inputs: withInputDefaults(opts.inputDefs, opts.inputs),
      host: createPageHost(page, {
        timeoutMs: timeout,
        resolveUrl: (u) => new URL(u, page.url()).toString(),
        checkUrl: async (u) =>
          (await allowed(u)) ? null : 'That address is not allowed from this install.',
      }),
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
}
