import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  Limiter,
  checkRedirectUri,
  parseScopes,
  pkceMatches,
  redirectMatches,
  validChallenge,
  withParams,
} from './oauth-core.js';

const open = { allowHosts: [] };

describe('return address rules', () => {
  it('allows https, loopback http and app links', () => {
    expect(checkRedirectUri('https://claude.ai/api/mcp/auth_callback', open)).toBeNull();
    expect(checkRedirectUri('http://127.0.0.1:33418/callback', open)).toBeNull();
    expect(checkRedirectUri('http://localhost/cb', open)).toBeNull();
    expect(checkRedirectUri('http://[::1]:8080/cb', open)).toBeNull();
    expect(checkRedirectUri('com.example.app:/oauth', open)).toBeNull();
  });
  it('refuses anything that could leak a code or run script', () => {
    for (const bad of [
      'http://evil.example/cb',
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      'https://claude.ai/cb#frag',
      'https://user:pw@claude.ai/cb',
      'https://*.claude.ai/cb',
      '/relative',
      'https://claude.ai/ cb',
      `https://claude.ai/${'a'.repeat(2001)}`,
    ])
      expect(checkRedirectUri(bad, open), bad).not.toBeNull();
  });
  it('limits hosts when the install sets OAUTH_REDIRECT_HOSTS', () => {
    const rules = { allowHosts: ['claude.ai'] };
    expect(checkRedirectUri('https://claude.ai/cb', rules)).toBeNull();
    expect(checkRedirectUri('https://claude.ai.evil.example/cb', rules)).toMatch(
      /OAUTH_REDIRECT_HOSTS/,
    );
    expect(checkRedirectUri('http://127.0.0.1:1/cb', rules)).not.toBeNull();
    expect(checkRedirectUri('com.example.app:/cb', rules)).not.toBeNull();
    expect(checkRedirectUri('http://localhost:1/cb', { allowHosts: ['localhost'] })).toBeNull();
  });
  it('matches exactly, except the port of a loopback address', () => {
    const reg = ['https://claude.ai/cb', 'http://127.0.0.1/callback'];
    expect(redirectMatches(reg, 'https://claude.ai/cb')).toBe(true);
    expect(redirectMatches(reg, 'https://claude.ai/cb/')).toBe(false);
    expect(redirectMatches(reg, 'https://claude.ai/cb?x=1')).toBe(false);
    expect(redirectMatches(reg, 'https://claude.ai:444/cb')).toBe(false);
    expect(redirectMatches(reg, 'http://127.0.0.1:5555/callback')).toBe(true);
    expect(redirectMatches(reg, 'http://127.0.0.1:5555/other')).toBe(false);
    expect(redirectMatches(reg, 'http://localhost:5555/callback')).toBe(false);
  });
});

describe('scopes', () => {
  it('asks for everything when the app names none, ignores offline_access, refuses unknown', () => {
    expect(parseScopes(undefined)).toEqual(['run', 'read', 'write']);
    expect(parseScopes('read offline_access')).toEqual(['read']);
    expect(parseScopes('read admin')).toBeNull();
  });
});

describe('PKCE S256', () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  it('accepts the right verifier only', () => {
    expect(validChallenge(challenge)).toBe(true);
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches(`${verifier}x`, challenge)).toBe(false);
    expect(pkceMatches('short', challenge)).toBe(false);
    expect(validChallenge('plain-text')).toBe(false);
  });
});

describe('helpers', () => {
  it('adds parameters and keeps existing ones', () => {
    expect(withParams('https://a.example/cb?x=1', { code: 'c', state: undefined })).toBe(
      'https://a.example/cb?x=1&code=c',
    );
  });
  it('limits calls per minute', () => {
    const l = new Limiter(2);
    expect(l.take('k', 0)).toBe(true);
    expect(l.take('k', 1)).toBe(true);
    expect(l.take('k', 2)).toBe(false);
    expect(l.take('k', 60_001)).toBe(true);
  });
});
