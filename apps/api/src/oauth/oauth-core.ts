import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { TOKEN_SCOPES, type TokenScope } from '@flowtest/contracts';

/**
 * Pure rules for OAuth sign-in, kept apart from the database so they can be tested on their own.
 * See docs/oauth-threat-model.md for why each rule exists.
 */

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (prefix: string, bytes = 32) =>
  `${prefix}${randomBytes(bytes).toString('base64url')}`;

/** Compares two strings in constant time (for client secrets). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Schemes that can run code or read files in a browser: never a return address. */
const BLOCKED_SCHEMES = new Set([
  'javascript',
  'data',
  'file',
  'vbscript',
  'about',
  'blob',
  'filesystem',
  'ftp',
  'ws',
  'wss',
  'chrome',
  'chrome-extension',
  'view-source',
]);

export type RedirectRules = {
  /** Allowed https hosts; empty means any. When set, loopback needs "localhost" in the list and app links are refused. */
  allowHosts: string[];
};

/**
 * Checks one return address an app registers. Answers a plain message when it is refused.
 * Allowed: https; http only to this computer (loopback, RFC 8252); private app links such as
 * com.example.app:/callback. Never fragments, user names, wildcards or schemes a browser runs.
 */
export function checkRedirectUri(raw: string, rules: RedirectRules): string | null {
  if (raw.length > 2000) return 'A return address is too long.';
  if (/[\s*]/.test(raw)) return 'A return address may not contain spaces or wildcards.';
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return `"${raw.slice(0, 100)}" is not a full address.`;
  }
  if (u.hash || raw.includes('#')) return 'A return address may not contain a # part.';
  if (u.username || u.password) return 'A return address may not contain a user name.';
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  const host = u.hostname.toLowerCase();
  const limited = rules.allowHosts.length > 0;
  if (scheme === 'https') {
    if (!host) return 'A return address needs a host name.';
    if (limited && !rules.allowHosts.includes(host))
      return `This install only lets apps return to: ${rules.allowHosts.join(', ')}. Ask the administrator to add ${host} to OAUTH_REDIRECT_HOSTS.`;
    return null;
  }
  if (scheme === 'http') {
    if (!LOOPBACK.has(host))
      return 'Plain http is only allowed for addresses on this computer (localhost or 127.0.0.1). Use https.';
    if (limited && !rules.allowHosts.includes('localhost'))
      return 'This install does not let apps return to localhost.';
    return null;
  }
  if (BLOCKED_SCHEMES.has(scheme))
    return `Return addresses that start with ${scheme}: are not allowed.`;
  if (limited) return 'This install only allows https return addresses.';
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme)) return 'That return address has an unknown scheme.';
  return null;
}

/**
 * The address an authorization request names must equal a registered one exactly. The one exception (RFC 8252
 * section 7.3): native apps on this computer pick a free port each time, so loopback addresses match on
 * everything except the port.
 */
export function redirectMatches(registered: readonly string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  let a: URL;
  try {
    a = new URL(asked);
  } catch {
    return false;
  }
  if (a.protocol !== 'http:' || !LOOPBACK.has(a.hostname)) return false;
  return registered.some((r) => {
    try {
      const u = new URL(r);
      return (
        u.protocol === 'http:' &&
        u.hostname === a.hostname &&
        u.pathname === a.pathname &&
        u.search === a.search
      );
    } catch {
      return false;
    }
  });
}

/** The host shown on the consent screen for a return address (an app link shows its scheme). */
export function redirectHost(uri: string): string {
  try {
    const u = new URL(uri);
    return u.host || `${u.protocol}`;
  } catch {
    return uri.slice(0, 60);
  }
}

/**
 * Turns a space-separated scope string into FlowTest scopes. A missing scope asks for everything (the person
 * narrows it on the consent screen). "offline_access" is accepted and ignored: refresh tokens are always issued.
 * Answers null for an unknown scope.
 */
export function parseScopes(raw: string | undefined): TokenScope[] | null {
  if (!raw || !raw.trim()) return [...TOKEN_SCOPES];
  const out = new Set<TokenScope>();
  for (const s of raw.trim().split(/\s+/)) {
    if (s === 'offline_access') continue;
    if (!(TOKEN_SCOPES as readonly string[]).includes(s)) return null;
    out.add(s as TokenScope);
  }
  return out.size ? [...out] : [...TOKEN_SCOPES];
}

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export const validChallenge = (c: string) => CHALLENGE.test(c);

/** PKCE S256 (RFC 7636): base64url(sha256(verifier)) must equal the challenge sent at the start. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!VERIFIER.test(verifier)) return false;
  const computed = createHash('sha256').update(verifier).digest('base64url');
  return safeEqual(computed, challenge);
}

/** Adds query parameters to a return address, keeping any it already has. */
export function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/** Small in-memory limiter for the public OAuth endpoints: `max` calls a minute per key. */
export class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number) {}
  take(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= this.max) return false;
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.hits.clear();
    return true;
  }
  reset(): void {
    this.hits.clear();
  }
}
