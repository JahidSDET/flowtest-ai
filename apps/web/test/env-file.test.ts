import { describe, expect, it } from 'vitest';
import { looksSecret, parseEnvFile } from '../src/lib/env-file';

describe('.env text', () => {
  it('reads names and values, quotes, export and comments', () => {
    const m = parseEnvFile(
      [
        '# a comment',
        'USER_EMAIL=me@example.com',
        'export PASSWORD="p #1 \\"x\\""',
        "TOKEN='abc def'",
        'BASE_URL=https://x.test # staging',
        'EMPTY=',
        'not a line',
        '',
      ].join('\r\n'),
    );
    expect(Object.fromEntries(m)).toEqual({
      USER_EMAIL: 'me@example.com',
      PASSWORD: 'p #1 "x"',
      TOKEN: 'abc def',
      BASE_URL: 'https://x.test',
      EMPTY: '',
    });
  });
  it('marks likely secrets', () => {
    expect(['PASSWORD', 'API_KEY', 'AUTH_TOKEN', 'client_secret'].every(looksSecret)).toBe(true);
    expect(['USER_EMAIL', 'BASE_URL'].some(looksSecret)).toBe(false);
  });
});
