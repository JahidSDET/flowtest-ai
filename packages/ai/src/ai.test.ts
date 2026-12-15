import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  AiError,
  FakeProvider,
  completeJson,
  createProvider,
  extractJson,
  hasSensitive,
  redact,
} from './index.js';

let server: Server;
let base = '';
const seen: { url: string; headers: Record<string, unknown>; body: unknown }[] = [];
let status = 200;

beforeAll(async () => {
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', headers: req.headers, body: JSON.parse(data || '{}') });
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/v1/messages')) {
        res.end(
          JSON.stringify({
            model: 'claude-sonnet-5-5',
            content: [{ type: 'text', text: 'hello' }],
            usage: { input_tokens: 11, output_tokens: 3 },
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            model: 'local',
            choices: [{ message: { content: 'hi there' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 7, completion_tokens: 2 },
          }),
        );
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe('providers', () => {
  it('Anthropic sends the key, version and messages and reads usage', async () => {
    status = 200;
    const p = createProvider({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      apiKey: 'k-123',
      baseUrl: base,
    });
    const r = await p.complete({
      system: 'Be brief.',
      messages: [{ role: 'user', content: 'Hi' }],
      maxTokens: 50,
    });
    expect(r).toMatchObject({ text: 'hello', usage: { inputTokens: 11, outputTokens: 3 } });
    const call = seen.at(-1)!;
    expect(call.url).toBe('/v1/messages');
    expect(call.headers['x-api-key']).toBe('k-123');
    expect(call.headers['anthropic-version']).toBe('2023-06-01');
    expect(call.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      system: 'Be brief.',
      max_tokens: 50,
    });
  });

  it('OpenAI-compatible works without a key (local model)', async () => {
    status = 200;
    const p = createProvider({
      provider: 'openai-compatible',
      model: 'llama',
      baseUrl: `${base}/v1`,
    });
    const r = await p.complete({
      system: 'S',
      messages: [{ role: 'user', content: 'Hi' }],
      maxTokens: 10,
    });
    expect(r.text).toBe('hi there');
    expect(r.usage).toEqual({ inputTokens: 7, outputTokens: 2 });
    const call = seen.at(-1)!;
    expect(call.url).toBe('/v1/chat/completions');
    expect(call.headers.authorization).toBeUndefined();
    expect((call.body as { messages: unknown[] }).messages[0]).toEqual({
      role: 'system',
      content: 'S',
    });
  });

  it('says how to fix a rejected key, a busy service and a missing key', async () => {
    const p = createProvider({ provider: 'anthropic', model: 'm', apiKey: 'bad', baseUrl: base });
    status = 401;
    await expect(p.complete({ messages: [], maxTokens: 1 })).rejects.toMatchObject({
      code: 'auth',
    });
    status = 429;
    await expect(p.complete({ messages: [], maxTokens: 1 })).rejects.toMatchObject({
      code: 'rate_limited',
    });
    const none = createProvider({ provider: 'anthropic', model: 'm' });
    await expect(none.complete({ messages: [], maxTokens: 1 })).rejects.toMatchObject({
      code: 'not_configured',
    });
    status = 200;
  });

  it('reports an unreachable service in plain words', async () => {
    const p = createProvider({
      provider: 'openai-compatible',
      model: 'm',
      baseUrl: 'http://127.0.0.1:1',
      timeoutMs: 2000,
    });
    const err = await p.complete({ messages: [], maxTokens: 1 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).message).toMatch(/could not reach/i);
  });
});

describe('redact', () => {
  it('replaces known secret values with their names, longest first', () => {
    const out = redact('login with hunter2hunter2 or hunter2', [
      { name: 'password', value: 'hunter2' },
      { name: 'long', value: 'hunter2hunter2' },
    ]);
    expect(out).toBe('login with {{long}} or {{password}}');
  });
  it('masks token and password shapes', () => {
    const text =
      'Authorization: Bearer abcdefghijklmnop1234 and password=Sup3rS3cret, key sk-abcdefghijklmnopqrst';
    const out = redact(text);
    expect(out).not.toContain('abcdefghijklmnop1234');
    expect(out).not.toContain('Sup3rS3cret');
    expect(out).not.toContain('sk-abcdefghijklmnopqrst');
    expect(redact('postgres://admin:s3cretpw@db/app')).toBe('postgres://admin:{{password}}@db/app');
  });
  it('leaves ordinary text and tiny values alone', () => {
    expect(redact('Click the Sign in button', [{ name: 'x', value: 'in' }])).toBe(
      'Click the Sign in button',
    );
    expect(hasSensitive('nothing secret')).toBe(false);
    expect(hasSensitive('token: abc12345')).toBe(true);
  });
});

describe('structured output', () => {
  const Schema = z.object({ steps: z.array(z.string()).min(1) });
  it('extracts JSON from fences and prose', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":1} done')).toEqual({ a: 1 });
    expect(() => extractJson('no json here')).toThrow(AiError);
  });
  it('accepts a valid answer without a retry', async () => {
    const p = new FakeProvider(['{"steps":["a"]}']);
    const r = await completeJson(p, Schema, {
      messages: [{ role: 'user', content: 'x' }],
      maxTokens: 10,
    });
    expect(r.value.steps).toEqual(['a']);
    expect(r.attempts).toBe(1);
  });
  it('retries once with the problems listed, and adds up usage', async () => {
    const p = new FakeProvider(['{"steps":[]}', '{"steps":["ok"]}']);
    const r = await completeJson(p, Schema, {
      messages: [{ role: 'user', content: 'x' }],
      maxTokens: 10,
    });
    expect(r.attempts).toBe(2);
    expect(p.requests[1]!.messages.at(-1)!.content).toContain('steps');
    expect(r.usage.inputTokens).toBeGreaterThan(p.requests[0]!.messages.length);
  });
  it('fails clearly when the second answer is still wrong', async () => {
    const p = new FakeProvider(['nope', 'still nope']);
    await expect(
      completeJson(p, Schema, { messages: [{ role: 'user', content: 'x' }], maxTokens: 10 }),
    ).rejects.toMatchObject({ code: 'invalid_output' });
    expect(p.requests).toHaveLength(2);
  });
});
