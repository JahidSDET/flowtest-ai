import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { OpenAPIObject } from 'openapi3-ts/oas31';
import type { z } from './zod.js';
import { ErrorResponseSchema } from './errors.js';
import { HealthResponseSchema, ReadyResponseSchema } from './health.js';

/** Add each new endpoint here. This registry is the single source for OpenAPI and the typed client. */
export function buildRegistry(): OpenAPIRegistry {
  const registry = new OpenAPIRegistry();
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health',
    operationId: 'getHealth',
    summary: 'Liveness check',
    tags: ['system'],
    responses: {
      200: { description: 'The API process is running', ...json(HealthResponseSchema) },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    operationId: 'getReady',
    summary: 'Readiness check (database reachable)',
    tags: ['system'],
    responses: {
      200: { description: 'Ready to serve traffic', ...json(ReadyResponseSchema) },
      503: { description: 'Not ready', ...json(ReadyResponseSchema) },
    },
  });
  registry.register('ErrorResponse', ErrorResponseSchema);
  return registry;
}

export function buildOpenApiDocument(version = '0.1.0'): OpenAPIObject {
  const registry = buildRegistry();
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'FlowTest API', version },
    servers: [{ url: '/' }],
  });
}
