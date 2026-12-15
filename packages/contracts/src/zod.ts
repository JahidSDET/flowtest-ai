import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Must run before any schema is created, so every contract imports `z` from here.
extendZodWithOpenApi(z);
export { z };
