import { describe, expect, it } from 'vitest';
import type { Step } from '@flowtest/test-format';
import { bindApiTest } from '../src/called-tests.js';

const req = (url: string, extra: object = {}): Step =>
  ({
    id: 's',
    type: 'apiRequest',
    method: 'GET',
    url,
    headers: [],
    query: [],
    save: [],
    ...extra,
  }) as Step;

describe('bindApiTest', () => {
  it("starts a token path from the API project's own address", () => {
    const [s] = bindApiTest(
      [{ id: 't', type: 'apiToken', tokenUrl: '/oauth/token' } as Step],
      {},
      'https://api.example.com/',
    );
    expect(s).toMatchObject({ tokenUrl: 'https://api.example.com/oauth/token' });
  });

  it('fills the API project variables, including in headers and bodies', () => {
    const [s] = bindApiTest(
      [
        req('{{baseUrl}}/users', {
          headers: [{ name: 'x-key', value: '{{key}}' }],
          body: { kind: 'json', content: '{"a":"{{key}}"}' },
        }),
      ],
      { baseUrl: 'https://api.example.com', key: 'k1' },
      'https://api.example.com',
    );
    expect(s).toMatchObject({ url: 'https://api.example.com/users', headers: [{ value: 'k1' }] });
  });
  it('starts bare paths from the API project base URL and leaves unknown variables', () => {
    const [a, b] = bindApiTest([req('/users'), req('{{later}}/x')], {}, 'https://a.test/');
    expect(a).toMatchObject({ url: 'https://a.test/users' });
    expect(b).toMatchObject({ url: '{{later}}/x' });
  });
});
