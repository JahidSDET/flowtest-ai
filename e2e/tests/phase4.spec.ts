import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 4 in a real browser behind the install's security headers (runs after the journey, which leaves the Owner
 * olive@acme.test behind): Claude's OAuth sign-in from discovery to a working connector call and a disconnect, and
 * "Organize my tests" from dry run to undo.
 */
test.describe.configure({ mode: 'serial' });

const PASSWORD = 'correct horse battery';
const EMAIL = 'olive@acme.test';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

async function signIn(page: Page) {
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('Claude signs in with OAuth, uses the connector, and is disconnected from Settings', async ({
  page,
  request,
  baseURL,
}) => {
  // Discovery: the connector's 401 points at the metadata, which the proxy serves from the site root.
  const first = await request.post('/api/v1/mcp', {
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    headers: { Accept: 'application/json, text/event-stream' },
  });
  expect(first.status()).toBe(401);
  expect(first.headers()['www-authenticate']).toContain('resource_metadata=');
  const prm = await (await request.get('/.well-known/oauth-protected-resource/api/v1/mcp')).json();
  expect(prm.resource).toBe(`${baseURL}/api/v1/mcp`);
  const asm = await (await request.get('/.well-known/oauth-authorization-server')).json();
  expect(asm.code_challenge_methods_supported).toEqual(['S256']);

  const client = await (
    await request.post('/api/v1/oauth/register', {
      data: { client_name: 'Claude', redirect_uris: [CALLBACK] },
    })
  ).json();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = new URL('/api/v1/oauth/authorize', baseURL);
  for (const [k, v] of Object.entries({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'e2e-state',
    scope: 'read write run',
    resource: `${baseURL}/api/v1/mcp`,
  }))
    authorize.searchParams.set(k, v);

  // The browser never really leaves for claude.ai: the return is caught here.
  let returned: URL | undefined;
  await page.route('https://claude.ai/**', async (route) => {
    returned = new URL(route.request().url());
    await route.fulfill({ status: 200, body: 'back in Claude' });
  });

  // Signed out: the consent screen sends the person to sign in and back again.
  await page.goto(authorize.toString());
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await signIn(page);
  await expect(page).toHaveURL(/\/oauth\/consent\?request=/);
  await expect(page.getByRole('heading', { name: 'Allow an app to use FlowTest Genius?' })).toBeVisible();
  await expect(page.getByText('calls itself "Claude"')).toBeVisible();
  await expect(page.getByText('Known app')).toBeVisible();
  const consent = await page.request.get(page.url());
  expect(consent.headers()['x-frame-options']).toBe('DENY');
  // Allow less than asked: no editing.
  await page.getByLabel('Create and edit tests and suites').uncheck();
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect.poll(() => returned?.searchParams.get('state')).toBe('e2e-state');
  const code = returned!.searchParams.get('code')!;

  const tokens = await (
    await request.post('/api/v1/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: CALLBACK,
        client_id: client.client_id,
        code_verifier: verifier,
      },
    })
  ).json();
  expect(tokens.scope).toBe('read run');
  const call = await request.post('/api/v1/mcp', {
    data: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${tokens.access_token}`,
    },
  });
  expect(call.status()).toBe(200);

  // Settings lists the app; disconnecting stops its token at once.
  await page.goto('/integrations/claude');
  const row = page.getByRole('row', { name: /Claude/ });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Claude is disconnected.')).toBeVisible();
  const after = await request.post('/api/v1/mcp', {
    data: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    headers: {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${tokens.access_token}`,
    },
  });
  expect(after.status()).toBe(401);
});

test('Organize my tests: dry run, confirm, apply, then undo', async ({ page }) => {
  await page.goto('/sign-in');
  await signIn(page);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const project = await (
    await page.request.post('/api/v1/projects', { data: { name: 'Organize demo' } })
  ).json();
  const created = await page.request.post(`/api/v1/projects/${project.id}/tests`, {
    data: {
      name: 'Sign in',
      definition: {
        schemaVersion: 2,
        steps: [
          { id: 'a', type: 'navigate', url: '{{baseUrl}}/login' },
          {
            id: 'b',
            type: 'fill',
            value: 'olive',
            target: { locators: [{ kind: 'label', value: 'Username' }] },
          },
          {
            id: 'c',
            type: 'click',
            target: { locators: [{ kind: 'role', value: 'button', name: 'Sign in' }] },
          },
        ],
      },
    },
  });
  expect(created.status()).toBe(201);
  const testId = (await created.json()).id as string;

  await page.goto(`/projects/${project.id}/pages`);
  await page.getByRole('button', { name: 'Check what would change' }).click();
  await expect(
    page.getByText(/2 steps in 1 tests would point at 2 elements on 1 pages/),
  ).toBeVisible();
  // The dry run changed nothing.
  const before = await (await page.request.get(`/api/v1/tests/${testId}`)).json();
  expect(before.currentVersion).toBe(1);

  await page.getByRole('button', { name: 'Organize 1 tests' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Organize 1 tests' }).click();
  await expect(page.getByText('1 tests organized: 1 new pages and 2 new elements.')).toBeVisible();
  const organized = await (await page.request.get(`/api/v1/tests/${testId}`)).json();
  expect(organized.currentVersion).toBe(2);
  expect(organized.definition.steps[2].target.elementId).toBeTruthy();

  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('1 tests are back to how they were.')).toBeVisible();
  const undone = await (await page.request.get(`/api/v1/tests/${testId}`)).json();
  expect(undone.currentVersion).toBe(3);
  expect(undone.definition.steps[2].target.elementId).toBeUndefined();
});
