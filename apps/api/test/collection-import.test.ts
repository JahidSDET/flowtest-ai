import { describe, expect, it } from 'vitest';
import {
  CollectionError,
  parseCurl,
  parsePostman,
  shellWords,
} from '../src/library/collection-import.js';

describe('shellWords', () => {
  it('handles quotes, escapes and line breaks', () => {
    expect(shellWords(`curl 'a b' "c \\"d\\"" e\\ f \\\n g`)).toEqual([
      'curl',
      'a b',
      'c "d"',
      'e f',
      'g',
    ]);
    expect(shellWords("x $'a\\nb'")).toEqual(['x', 'a\nb']);
  });
});

describe('parseCurl', () => {
  it('reads a JSON POST with a bearer token', () => {
    const r = parseCurl(
      `curl -X POST 'https://api.test/v1/items?x=1&y=two' -H 'Authorization: Bearer abc' -H 'Content-Type: application/json' -d '{"name":"a"}'`,
    );
    expect(r).toMatchObject({
      method: 'POST',
      url: 'https://api.test/v1/items',
      query: [
        { name: 'x', value: '1' },
        { name: 'y', value: 'two' },
      ],
      auth: { kind: 'bearer', token: 'abc' },
      body: { kind: 'json', content: '{"name":"a"}' },
      headers: [],
    });
  });
  it('defaults to POST with data, reads basic auth and form data', () => {
    const r = parseCurl('curl https://a.test/login -u me:pw -d "a=1&b=2" -H "X-Id: 7"');
    expect(r).toMatchObject({
      method: 'POST',
      auth: { kind: 'basic', username: 'me', password: 'pw' },
      body: { kind: 'form', content: 'a=1\nb=2' },
      headers: [{ name: 'X-Id', value: '7' }],
    });
  });
  it('explains what is wrong', () => {
    expect(() => parseCurl('wget x')).toThrow(CollectionError);
    expect(() => parseCurl('curl -X GET')).toThrow(/No web address/);
    expect(() => parseCurl('curl -F a=@x https://a.test')).toThrow(/uploads/);
  });
});

const collection = {
  info: {
    name: 'Shop',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [{ key: 'baseUrl', value: 'https://shop.test' }],
  item: [
    {
      name: 'Orders',
      item: [
        {
          name: 'Create order',
          event: [{ listen: 'test', script: { exec: ['pm.test()'] } }],
          request: {
            method: 'POST',
            header: [
              { key: 'X-A', value: '1' },
              { key: 'X-Off', value: '2', disabled: true },
            ],
            url: { raw: '{{baseUrl}}/orders?dry=1', query: [{ key: 'dry', value: '1' }] },
            body: { mode: 'raw', raw: '{"qty":{{qty}}}', options: { raw: { language: 'json' } } },
            auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] },
          },
        },
      ],
    },
    { name: 'Health', request: { method: 'GET', url: '{{baseUrl}}/health' } },
    {
      name: 'Upload',
      request: { method: 'POST', url: '{{baseUrl}}/up', body: { mode: 'formdata', formdata: [] } },
    },
  ],
};

describe('parsePostman', () => {
  it('keeps folders, skips what it cannot import and lists the variables', () => {
    const p = parsePostman(JSON.stringify(collection));
    expect(p.name).toBe('Shop');
    expect(p.variables).toEqual(['baseUrl']);
    expect(p.scripts).toBe(1);
    expect(p.skipped).toEqual([
      { name: 'Upload', reason: 'its body type "formdata" is not supported yet' },
    ]);
    expect(p.root.items.map((i) => i.name)).toEqual(['Health']);
    const order = p.root.folders[0]!.items[0]!.request;
    expect(order).toMatchObject({
      method: 'POST',
      url: '{{baseUrl}}/orders',
      query: [{ name: 'dry', value: '1' }],
      headers: [{ name: 'X-A', value: '1' }],
      auth: { kind: 'bearer', token: '{{token}}' },
    });
    // {{qty}} is not valid JSON until it is filled in, so the body is kept as JSON text.
    expect(order.body).toMatchObject({ kind: 'json', content: '{"qty":{{qty}}}' });
  });
  it('rejects other files', () => {
    expect(() => parsePostman('{nope')).toThrow(/not valid JSON/);
    expect(() => parsePostman('{"a":1}')).toThrow(/not a Postman collection/);
  });
});
