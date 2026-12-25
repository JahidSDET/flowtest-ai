import type { NextFunction, Request, Response } from 'express';
import type { Env } from '../config.js';

/** Browser addresses allowed to call this API with a session cookie. Shared with the sign-in routes. */
export function trustedOrigins(env: Env): string[] {
  const list = [env.APP_URL, ...env.TRUSTED_ORIGINS.split(',').map((s) => s.trim())].filter(
    Boolean,
  );
  if (env.NODE_ENV !== 'production') list.push('http://localhost:3000', 'http://localhost:8080');
  return list.map((o) => {
    try {
      return new URL(o).origin;
    } catch {
      return o;
    }
  });
}

/** The only routes the Chrome recorder extension calls with the browser's session cookie. */
const EXTENSION_ROUTES = /^\/api\/v1\/(recordings\/[^/]+(\/|$)|projects\/[^/]+\/recordings$)/;
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/;

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
/** OAuth protocol endpoints: called by apps, never with a cookie, and they never read one. The consent decision is not among them. */
const OAUTH_PROTOCOL = /^\/api\/v1\/oauth\/(token|register|revoke)$/;

/**
 * Cross-site request forgery defence for cookie sessions, on top of SameSite cookies.
 * A request that changes data must come from this site: its Origin has to be the site's own
 * address or a trusted origin. Browsers always say where a cross-site request came from, so a
 * forged form or script on another site is refused. Requests with an API token have no cookie
 * to abuse and are not affected. Sign-in routes are checked by Better Auth itself.
 */
export function csrfGuard(trusted: string[]) {
  const allowed = new Set(trusted);
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE.has(req.method) || req.path.startsWith('/api/v1/auth/')) return next();
    if (OAUTH_PROTOCOL.test(req.path)) return next();
    if (/^Bearer ft_/.test(req.headers.authorization ?? '')) return next();
    const origin = req.headers.origin;
    const fetchSite = req.headers['sec-fetch-site'];
    let ok: boolean;
    if (typeof origin === 'string' && origin !== 'null') {
      const own = `${req.protocol}://${req.headers.host ?? ''}`;
      // Only a browser extension can send an extension origin; a web page cannot forge one.
      ok =
        allowed.has(origin) ||
        origin === own ||
        (EXTENSION_ORIGIN.test(origin) && EXTENSION_ROUTES.test(req.path));
    } else if (origin === 'null') {
      ok = false;
    } else {
      // No Origin: a command-line tool or an older browser. Refuse only when the browser says it is cross-site.
      ok = fetchSite !== 'cross-site';
    }
    if (!ok) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message:
            'This request came from another website, so it was blocked. Use FlowTest Genius from its own address.',
        },
      });
      return;
    }
    next();
  };
}

/** Response headers for the API: it only returns data, so browsers may not sniff, frame or cache it. */
export function apiHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  if (!req.path.endsWith('/openapi.json')) res.setHeader('Cache-Control', 'no-store');
  next();
}
