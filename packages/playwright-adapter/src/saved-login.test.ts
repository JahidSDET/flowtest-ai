import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { StepSchema, type Step } from '@flowtest/test-format';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runTest, type RunHooks, type RunTestInput } from './run.js';
import { stepCode } from './steps.js';
import { executablePath, noBrowser } from './test-browsers.js';

type Loose = Record<string, unknown>;
let n = 0;
const step = (s: Loose): Step => StepSchema.parse({ id: `s${String(++n)}`, ...s });
const css = (value: string) => ({ locators: [{ kind: 'css' as const, value }] });

describe('page title check: exported code', () => {
  const ctx = { groupFn: () => undefined, groupName: () => undefined };
  it('uses toHaveTitle', () => {
    expect(stepCode(step({ type: 'assertTitle', text: 'Shop', match: 'equals' }), ctx)).toEqual([
      '// Check that the page title is "Shop"',
      "await expect(page).toHaveTitle('Shop');",
    ]);
    expect(stepCode(step({ type: 'assertTitle', text: 'Shop' }), ctx)).toEqual([
      '// Check that the page title contains "Shop"',
      "await expect(page).toHaveTitle(containing('Shop'));",
    ]);
  });
});

describe.skipIf(noBrowser)('saved login and page title (real browser)', { timeout: 40_000 }, () => {
  // /secret only answers when the session cookie is there; /login sets it.
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    const signedIn = /(^|; )session=ok/.test(req.headers.cookie ?? '');
    if (req.url === '/login') {
      res.setHeader('set-cookie', 'session=ok; Path=/');
      res.end('<title>Signed in</title><h1>Welcome</h1>');
    } else if (req.url === '/secret')
      res.end(
        signedIn
          ? '<title>Orders - Shop</title><h1>Your orders</h1>'
          : '<title>Please sign in</title><h1>Signed out</h1>',
      );
    else res.end('<title>Home</title>');
  });
  let baseUrl = '';
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  afterAll(() => server.close());

  async function run(steps: Step[], more: Partial<RunTestInput> = {}, saved?: string[]) {
    let error: string | undefined;
    const hooks: RunHooks = {
      stepFinished: async (e) => void (error ??= e.error),
      rowFinished: async () => undefined,
      isCancelled: async () => false,
      saveLogin: async (state) => void saved?.push(state),
    };
    const outcome = await runTest(
      {
        test: { name: 't', definition: { schemaVersion: 4, steps } },
        baseUrl,
        variables: {},
        secretValues: [],
        stepGroups: [],
        browser: 'chromium',
        stepTimeoutMs: 3000,
        deadline: Date.now() + 60_000,
        trace: 'off',
        video: 'off',
        executablePath,
        ...more,
      },
      hooks,
    );
    return { status: outcome.status, error };
  }
  const secretPage = [
    step({ type: 'navigate', url: '{{baseUrl}}/secret' }),
    step({ type: 'assertText', target: css('h1'), text: 'Your orders' }),
  ];

  it('checks the page title, containing or equal', async () => {
    const steps = (text: string, match: string) => [
      step({ type: 'navigate', url: '{{baseUrl}}/secret' }),
      step({ type: 'assertTitle', text, match }),
    ];
    expect((await run(steps('Please sign', 'contains'))).status).toBe('PASSED');
    expect((await run(steps('Please sign in', 'equals'))).status).toBe('PASSED');
    const bad = await run(steps('Orders', 'contains'));
    expect(bad.status).toBe('FAILED');
    expect(bad.error).toContain('Please sign in');
  });

  it('hands the sign-in over when the test passes, and the next test starts signed in', async () => {
    const saved: string[] = [];
    const login = await run(
      [
        step({ type: 'navigate', url: '{{baseUrl}}/login' }),
        step({ type: 'assertTitle', text: 'Signed in' }),
      ],
      { saveLogin: true },
      saved,
    );
    expect(login.status).toBe('PASSED');
    expect(saved).toHaveLength(1);
    expect((await run(secretPage)).status).toBe('FAILED'); // no saved login: signed out
    expect((await run(secretPage, { loginState: saved[0]! })).status).toBe('PASSED');
  });

  it('keeps no sign-in from a test that failed', async () => {
    const saved: string[] = [];
    const out = await run(
      [
        step({ type: 'navigate', url: '{{baseUrl}}/login' }),
        step({ type: 'assertTitle', text: 'Something else' }),
      ],
      { saveLogin: true },
      saved,
    );
    expect(out.status).toBe('FAILED');
    expect(saved).toHaveLength(0);
  });

  it('starts signed out when the saved login cannot be read', async () => {
    expect((await run(secretPage, { loginState: 'not json' })).status).toBe('FAILED');
  });
});
