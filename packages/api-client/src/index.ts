import createClient from 'openapi-fetch';
import type { paths } from './schema.js';

export type { paths, components } from './schema.js';

/** Typed client generated from the Zod contracts. The browser uses same-origin URLs, so baseUrl is usually ''. */
export function createApiClient(baseUrl = '') {
  return createClient<paths>({ baseUrl, credentials: 'include' });
}
