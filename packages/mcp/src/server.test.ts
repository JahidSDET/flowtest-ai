import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { FlowTestClient, createServer, TOOLS } from './server.js';

type Call = { method: string; path: string; body?: unknown; auth?: string; tool?: string };

async function connect(answer: (c: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fake = async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const call: Call = {
      method: String(init.method),
      path: u.pathname.replace('/api/v1', '') + u.search,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      auth: (init.headers as Record<string, string>).Authorization,
      tool: (init.headers as Record<string, string>)['X-FlowTest-Client'],
    };
    calls.push(call);
    const r = answer(call);
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  };
  const server = createServer(new FlowTestClient('https://ft.test/', 'ft_secret', fake));
  const client = new Client({ name: 'test', version: '0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const text = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { text: (r.content as { text: string }[])[0]!.text, isError: Boolean(r.isError) };
  };
  return { client, calls, text };
}

const steps = {
  schemaVersion: 2,
  steps: [{ id: 's1', type: 'navigate', url: '{{baseUrl}}/login' }],
};

describe('FlowTest MCP tools', () => {
  it('lists every tool with honest read-only and destructive hints', async () => {
    const { client } = await connect(() => ({ json: {} }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of tools) {
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      const readOnly = ['get_', 'list_', 'look_', 'validate_', 'wait_'].some((p) =>
        t.name.startsWith(p),
      );
      expect(t.annotations?.readOnlyHint, t.name).toBe(readOnly);
    }
    // nothing can delete
    expect(tools.some((t) => /delete|remove|reveal|member/i.test(t.name))).toBe(false);
  });

  it('creates and edits environments with a login, sending the password only once', async () => {
    const { calls, text } = await connect(() => ({
      json: { id: 'e1', name: 'Staging', username: 'qa', hasPassword: true },
    }));
    const made = await text('create_environment', {
      projectId: 'p1',
      name: 'Staging',
      baseUrl: 'https://s.test',
      username: 'qa',
      password: 'Pw-1',
    });
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/projects/p1/environments' });
    expect(calls[0]!.body).toMatchObject({ username: 'qa', password: 'Pw-1' });
    expect(made.text).not.toContain('Pw-1');
    await text('update_environment', { environmentId: 'e1', password: '' });
    expect(calls[1]).toMatchObject({ method: 'PATCH', path: '/environments/e1' });
    expect(calls[1]!.body).toEqual({ password: '' });
  });

  it('reads through the API with the token and names the tool in a header', async () => {
    const { calls, text } = await connect((c) =>
      c.path.startsWith('/tests/t1')
        ? { json: { id: 't1', currentVersion: 3, definition: steps } }
        : { json: { items: [] } },
    );
    await text('list_tests', { projectId: 'p1', q: 'login' });
    expect(calls[0]).toMatchObject({
      method: 'GET',
      path: '/projects/p1/tests?q=login&limit=50',
      auth: 'Bearer ft_secret',
      tool: 'mcp/list_tests',
    });
    const t = await text('get_test', { testId: 't1' });
    expect(t.text).toContain('Go to {{baseUrl}}/login');
    expect(t.text).toContain('"currentVersion": 3');
  });

  it('validates steps locally and explains problems', async () => {
    const { calls, text } = await connect(() => ({ json: {} }));
    expect((await text('validate_test', { definition: steps })).text).toContain('"valid": true');
    const bad = await text('validate_test', {
      definition: { schemaVersion: 2, steps: [{ id: 's1', type: 'click' }] },
    });
    expect(bad.text).toContain('"valid": false');
    expect(calls).toHaveLength(0);
    expect((await text('get_test_format_guide')).text).toContain('Locator kinds, best first');
    expect((await text('get_test_format_guide')).text).toContain('Elements inside an iframe');
  });

  it('accepts Generate a value steps and random tokens, and explains a mistyped token', async () => {
    const { text } = await connect(() => ({ json: {} }));
    const good = await text('validate_test', {
      definition: {
        schemaVersion: 5,
        steps: [
          { id: 'g1', type: 'generateValue', kind: 'email', name: 'newEmail' },
          {
            id: 'g2',
            type: 'setVariable',
            name: 'x',
            value: '{{random.number(1,100)}} {{newEmail}}',
          },
        ],
      },
    });
    expect(good.text).toContain('"valid": true');
    expect(good.text).toContain('Make a random email address and save it as {{newEmail}}');
    const bad = await text('validate_test', {
      definition: {
        schemaVersion: 5,
        steps: [{ id: 'g1', type: 'setVariable', name: 'x', value: '{{random.number(9,1)}}' }],
      },
    });
    expect(bad.text).toContain('"valid": false');
    expect(bad.text).toContain('the smaller first');
    expect((await text('get_test_format_guide')).text).toContain('generateValue');
  });

  it('writes with the base version and runs with options', async () => {
    const { calls, text } = await connect(() => ({ json: { id: 'x', status: 'QUEUED' } }));
    await text('create_test', { projectId: 'p1', name: 'Sign in', definition: steps });
    await text('save_test_steps', {
      testId: 't1',
      definition: steps,
      baseVersion: 2,
      note: 'More',
    });
    await text('run_test', { testId: 't1', browser: 'firefox' });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /projects/p1/tests',
      'POST /tests/t1/versions',
      'POST /tests/t1/runs',
    ]);
    expect(calls[1]!.body).toEqual({ definition: steps, baseVersion: 2, note: 'More' });
    expect(calls[2]!.body).toEqual({ browser: 'firefox' });
  });

  it('waits until a run has finished', async () => {
    const { text } = await connect(() => ({ json: { id: 'r1', status: 'PASSED' } }));
    expect((await text('wait_for_run', { runId: 'r1', timeoutSeconds: 5 })).text).toContain(
      'PASSED',
    );
  });

  it('turns API errors into plain messages Claude can act on', async () => {
    const { text } = await connect((c) =>
      c.path.startsWith('/runs')
        ? {
            status: 404,
            json: { error: { code: 'NOT_FOUND', message: 'That run was not found.' } },
          }
        : {
            status: 401,
            json: { error: { code: 'UNAUTHENTICATED', message: 'That API token is not valid.' } },
          },
    );
    const a = await text('get_run', { runId: 'nope' });
    expect(a).toMatchObject({ isError: true });
    expect(a.text).toContain('That run was not found.');
    expect(a.text).toContain('"read" scope');
    const b = await text('list_projects');
    expect(b.text).toContain('Create a new token in FlowTest');
  });

  it('cuts very long answers', async () => {
    const { text } = await connect(() => ({ json: { blob: 'x'.repeat(100_000) } }));
    const r = await text('list_projects');
    expect(r.text.length).toBeLessThan(61_000);
    expect(r.text).toContain('[Cut:');
  });

  it('returns a page look as text plus a picture, and posts to the project', async () => {
    const { client, calls } = await connect(() => ({
      json: { url: 'https://x.test/', title: 'Hi', elements: [], screenshot: 'UE5H' },
    }));
    const r = await client.callTool({
      name: 'look_at_page',
      arguments: { projectId: 'p1', url: '/login' },
    });
    const parts = r.content as { type: string; text?: string; data?: string }[];
    expect(parts[0]!.text).toContain('"title": "Hi"');
    expect(parts[0]!.text).not.toContain('UE5H');
    expect(parts[1]).toMatchObject({ type: 'image', data: 'UE5H', mimeType: 'image/png' });
    expect(calls[0]!.path).toContain('/projects/p1/page-looks');
  });
});
