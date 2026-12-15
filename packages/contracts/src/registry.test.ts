import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from './registry.js';

describe('openapi document', () => {
  it('describes the health endpoints', () => {
    const doc = buildOpenApiDocument();
    expect(Object.keys(doc.paths ?? {})).toEqual(
      expect.arrayContaining(['/api/v1/health', '/api/v1/health/ready']),
    );
  });
});
