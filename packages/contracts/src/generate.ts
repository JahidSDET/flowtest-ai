import { writeFileSync } from 'node:fs';
import { buildOpenApiDocument } from './registry.js';

// Runs from dist/generate.js; writes packages/contracts/openapi.json
const out = new URL('../openapi.json', import.meta.url);
writeFileSync(out, JSON.stringify(buildOpenApiDocument(), null, 2));
console.log('openapi.json written');
