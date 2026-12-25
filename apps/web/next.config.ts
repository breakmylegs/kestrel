import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: root,
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@kestrel/core', '@kestrel/db', '@kestrel/integrations'],
  serverExternalPackages: ['pg', '@electric-sql/pglite', 'pino', 'mammoth', 'unpdf', 'sanitize-html', 'google-auth-library', '@googleapis/gmail', 'openai'],
  experimental: {
    serverActions: { bodySizeLimit: '2mb' },
  },
  typescript: { ignoreBuildErrors: false },
  async headers() {
    return [{
      // Document bytes are served with their own `sandbox` CSP and may be framed by this origin only (PDF preview).
      source: '/api/documents/:id/:kind(file|html)',
      headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }],
    }, {
      source: '/((?!api/documents/).*)',
      headers: [{ key: 'X-Frame-Options', value: 'DENY' }],
    }, {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
      ],
    }];
  },
};

export default config;
