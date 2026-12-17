import type { INestApplication } from '@nestjs/common';
import type { Express, NextFunction, Request, Response } from 'express';
import { Limiter } from './oauth-core.js';
import { OAuthError, OAuthService } from './oauth.service.js';

/** Calls a minute per client address on each public OAuth endpoint. */
export const OAUTH_LIMITS = { register: 10, authorize: 30, token: 60, revoke: 30 } as const;
const limiters = Object.fromEntries(
  Object.entries(OAUTH_LIMITS).map(([k, v]) => [k, new Limiter(v)]),
) as Record<keyof typeof OAUTH_LIMITS, Limiter>;

/** Forget all counters (used by tests). */
export function resetOAuthLimits(): void {
  for (const l of Object.values(limiters)) l.reset();
}

/**
 * The protocol endpoints use no cookies, so any site may call them (an app's browser-based client, for example).
 * They never read a session, which is why this is safe; the consent screen itself is same-origin only.
 */
function cors(req: Request, res: Response, next: NextFunction) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, MCP-Protocol-Version',
  );
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
}

function limited(kind: keyof typeof OAUTH_LIMITS) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (limiters[kind].take(`${kind}:${req.ip ?? 'unknown'}`)) return next();
    res.setHeader('Retry-After', '60');
    res
      .status(429)
      .json({
        error: 'slow_down',
        error_description: 'Too many requests. Wait a minute and try again.',
      });
  };
}

function oauthError(res: Response, e: unknown) {
  if (e instanceof OAuthError) {
    if (e.status === 401) res.setHeader('WWW-Authenticate', 'Basic realm="flowtest"');
    res.status(e.status).json({ error: e.error, error_description: e.description });
    return;
  }
  res
    .status(500)
    .json({ error: 'server_error', error_description: 'Sign-in failed on the server. Try again.' });
}

const body = (req: Request): Record<string, unknown> =>
  req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

/**
 * OAuth for the remote connector. Discovery lives at the site root (/.well-known/...), as MCP clients expect;
 * Caddy and the Next.js dev rewrite route those paths to the API. Everything else lives under /api/v1/oauth.
 */
export function mountOAuth(app: INestApplication, express: Express): void {
  const svc = app.get(OAuthService, { strict: false });

  const prm = (_req: Request, res: Response) => res.json(svc.protectedResourceMetadata());
  const asm = (_req: Request, res: Response) => res.json(svc.authorizationServerMetadata());
  for (const p of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/api/v1/mcp',
  ]) {
    express.options(p, cors);
    express.get(p, cors, prm);
  }
  for (const p of [
    '/.well-known/oauth-authorization-server',
    '/.well-known/openid-configuration',
    '/api/v1/oauth/metadata',
  ]) {
    express.options(p, cors);
    express.get(p, cors, asm);
  }

  express.options('/api/v1/oauth/register', cors);
  express.post('/api/v1/oauth/register', cors, limited('register'), async (req, res) => {
    try {
      res.status(201).json(await svc.register(body(req)));
    } catch (e) {
      oauthError(res, e);
    }
  });

  // A browser lands here from the app. Every outcome is a redirect: never an error page with app-supplied text.
  express.get('/api/v1/oauth/authorize', limited('authorize'), async (req, res) => {
    try {
      res.redirect(302, await svc.authorize(req.query as Record<string, unknown>));
    } catch {
      res.redirect(302, `${svc.issuer}/oauth/consent?error=server_error`);
    }
  });

  express.options('/api/v1/oauth/token', cors);
  express.post('/api/v1/oauth/token', cors, limited('token'), async (req, res) => {
    res.setHeader('Pragma', 'no-cache');
    try {
      res.json(await svc.token(body(req), req.headers.authorization));
    } catch (e) {
      oauthError(res, e);
    }
  });

  express.options('/api/v1/oauth/revoke', cors);
  express.post('/api/v1/oauth/revoke', cors, limited('revoke'), async (req, res) => {
    try {
      await svc.revoke(body(req), req.headers.authorization);
      res.status(200).end();
    } catch (e) {
      oauthError(res, e);
    }
  });
}
