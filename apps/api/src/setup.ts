import type { INestApplication } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { buildOpenApiDocument } from '@flowtest/contracts';
import { HttpExceptionFilter } from './common/http-exception.filter.js';

/** Shared by main.ts and tests so both run the same app. */
export function configureApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1', { exclude: [] });
  app.useGlobalFilters(new HttpExceptionFilter());
  const http = app.getHttpAdapter();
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
