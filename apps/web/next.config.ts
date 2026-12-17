import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  transpilePackages: ['@flowtest/ui', '@flowtest/api-client'],
  // In dev, proxy /api to the API so the browser stays same-origin (Caddy does this in Docker).
  // The OAuth discovery documents live at the site root, where apps such as Claude look for them.
  async rewrites() {
    const api = process.env.API_ORIGIN;
    return api
      ? [
          { source: '/api/:path*', destination: `${api}/api/:path*` },
          {
            source: '/.well-known/oauth-protected-resource/:path*',
            destination: `${api}/.well-known/oauth-protected-resource/:path*`,
          },
          {
            source: '/.well-known/oauth-authorization-server/:path*',
            destination: `${api}/.well-known/oauth-authorization-server/:path*`,
          },
          {
            source: '/.well-known/openid-configuration',
            destination: `${api}/.well-known/openid-configuration`,
          },
        ]
      : [];
  },
  // The consent screen may never be shown inside another site's frame (clickjacking an Allow click).
  async headers() {
    return [
      {
        source: '/oauth/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'no-store' },
        ],
      },
    ];
  },
};
export default config;
