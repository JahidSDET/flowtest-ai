import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  transpilePackages: ['@flowtest/ui', '@flowtest/api-client'],
  // In dev, proxy /api to the API so the browser stays same-origin (Caddy does this in Docker).
  async rewrites() {
    const api = process.env.API_ORIGIN;
    return api ? [{ source: '/api/:path*', destination: `${api}/api/:path*` }] : [];
  },
};
export default config;
