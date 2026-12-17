import type { INestApplication } from '@nestjs/common';
import { toNodeHandler } from 'better-auth/node';
import { Logger } from 'nestjs-pino';
import { buildOpenApiDocument } from '@flowtest/contracts';
import { HttpExceptionFilter } from './common/http-exception.filter.js';
import { apiHeaders, csrfGuard, trustedOrigins } from './common/csrf.js';
import { AUTH, ENV } from './common/tokens.js';
import type { Env } from './config.js';
import type { Auth } from './auth/auth.factory.js';
import { mountMcp } from './mcp/mcp-http.js';

/** Shared by main.ts and tests so both run the same app. Create the app with `bodyParser: false`. */
export async function configureApp(app: INestApplication): Promise<void> {
  app.setGlobalPrefix('api/v1', { exclude: [] });
  app.useGlobalFilters(new HttpExceptionFilter());
  const http = app.getHttpAdapter();
  const express = http.getInstance() as import('express').Express;
  express.set('trust proxy', 1); // Caddy sits in front; use the real client address for rate limits
  express.use(apiHeaders);
  try {
    express.use(csrfGuard(trustedOrigins(app.get<Env>(ENV, { strict: false }))));
  } catch {
    /* small test modules have no ENV */
  }
  // Better Auth reads the raw request itself, so it is mounted before the JSON body parser.
  let auth: Auth | undefined;
  try {
    auth = app.get<Auth>(AUTH, { strict: false });
  } catch {
    /* auth is not part of some small test modules */
  }
  if (auth) express.all('/api/v1/auth/*splat', toNodeHandler(auth));
  const { default: expressLib } = await import('express');
  // A content bundle can be large; the route still checks the role before it reads the body's meaning.
  app.use('/api/v1/admin/bundle', expressLib.json({ limit: '25mb' }));
  app.use(expressLib.json({ limit: '1mb' }));
  // Step screenshots arrive as raw image bytes; the service checks the real file type.
  app.use(
    '/api/v1/recordings',
    expressLib.raw({ type: ['image/png', 'image/jpeg'], limit: '4mb' }),
  );
  mountMcp(app, express);
  const doc = buildOpenApiDocument(process.env.APP_VERSION ?? '0.1.0');
  http.get('/api/v1/openapi.json', (_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json(doc),
  );
  try {
    app.useLogger(app.get(Logger));
  } catch {
    /* logger not registered in some tests */
  }
}
