import { describe, expect, it } from 'vitest';
import { SecretBox, environmentLogin, requestHeaderRules } from './secret-box.js';

describe('environmentLogin', () => {
  const box = new SecretBox(Buffer.alloc(32, 3));
  it('turns the saved login into {{username}} and {{password}} and marks the password secret', () => {
    const r = environmentLogin({ username: 'qa', password: box.encrypt('Pw-1') }, box);
    expect(r.variables).toEqual({ username: 'qa', password: 'Pw-1' });
    expect(r.secretValues).toEqual(['Pw-1']);
  });
  it('adds nothing for an environment without a login', () => {
    expect(environmentLogin({ username: null, password: null }, box)).toEqual({
      variables: {},
      secretValues: [],
    });
    expect(environmentLogin(null, box).variables).toEqual({});
  });
});

describe('requestHeaderRules', () => {
  const box = new SecretBox(Buffer.alloc(32, 3));
  const row = (over: object) => ({
    name: 'X-Env',
    action: 'set',
    value: 'a',
    isSecret: false,
    appliesTo: 'site',
    ...over,
  });
  it('decrypts secrets, and a test header replaces the environment one but keeps its reach', () => {
    const r = requestHeaderRules(
      [
        row({ appliesTo: 'all' }),
        row({ name: 'Authorization', value: box.encrypt('tok-1'), isSecret: true }),
      ],
      [
        { name: 'x-env', action: 'set', value: 'b', enabled: true },
        { name: 'X-Off', action: 'set', value: 'c', enabled: false },
      ],
      box,
    );
    expect(r.secretValues).toEqual(['tok-1']);
    expect(r.rules).toEqual([
      { name: 'Authorization', action: 'set', value: 'tok-1', appliesTo: 'site' },
      { name: 'x-env', action: 'set', value: 'b', appliesTo: 'all' },
    ]);
  });
});
