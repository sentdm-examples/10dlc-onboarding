import type { NextConfig } from 'next';

// A page of this console loads its script, its style and its font from its own origin and talks only to its own API, so the policy allows nothing else. Next.js writes its
// hydration data as inline scripts, which is why script-src and style-src carry 'unsafe-inline'. Development also needs 'unsafe-eval' for React's refresh.
const dev = process.env.NODE_ENV !== 'production';
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const config: NextConfig = {
  // The Docker image runs the standalone server (see the Dockerfile, which sets this when it builds). A plain build is for `next start`, which warns when it finds a standalone output.
  output: process.env.NEXT_STANDALONE === '1' ? 'standalone' : undefined,
  turbopack: { root: process.cwd() },
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: CSP },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default config;
