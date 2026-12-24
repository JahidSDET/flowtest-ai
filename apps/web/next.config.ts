import path from 'node:path';
import type { NextConfig } from 'next';

// Browser security headers on every page, so they hold behind any proxy (the install bundle's Caddy sets the same
// ones). Scripts keep 'unsafe-inline' because Next.js starts pages with an inline script; nonces are a later step.
// The strict policy is for production only: the dev server needs eval for hot reload.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ...(process.env.NODE_ENV === 'production'
    ? [
        {
          key: 'Content-Security-Policy',
          value:
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        },
      ]
    : []),
];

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
      { source: '/:path*', headers: securityHeaders },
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
