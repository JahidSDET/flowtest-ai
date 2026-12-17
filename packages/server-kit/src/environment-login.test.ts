import { describe, expect, it } from 'vitest';
import { SecretBox, environmentLogin } from './secret-box.js';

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
