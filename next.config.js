/** @type {import('next').NextConfig} */
const nextConfig = {
  // Security headers
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          // Content Security Policy (allow local ws:// only outside production)
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
              "img-src 'self' data: blob: https:",
              "font-src 'self' https://fonts.gstatic.com",
              "media-src 'self' blob:",
              process.env.NODE_ENV === 'production'
                ? "connect-src 'self' wss: https:"
                : "connect-src 'self' ws://localhost:* ws://127.0.0.1:* wss: https:",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
          // XSS Protection
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          // Content Type Options
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          // Referrer Policy
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          // Permissions Policy
          {
            key: 'Permissions-Policy',
            value: [
              'accelerometer=()',
              'camera=()',
              'geolocation=()',
              'gyroscope=()',
              'magnetometer=()',
              'microphone=(self)',
              'payment=()',
              'usb=()',
            ].join(', '),
          },
          // HTTP Strict Transport Security
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ],
      },
    ];
  },

  // React Strict Mode for better error detection
  reactStrictMode: true,

  // SWC loader for faster builds
  swcMinify: true,

  // Output as standalone for Docker deployments (let Vercel use its native output)
  output: process.env.VERCEL ? undefined : 'standalone',

  // Next.js 14.2.20: keep native C++ addons external so Webpack does not mis-bundle argon2.node
  experimental: {
    serverComponentsExternalPackages: ['argon2'],
  },

  // Optimize bundles
  optimizeFonts: true,

  // Image domains
  images: {
    domains: ['images.unsplash.com', 'avatar.vercel.app'],
    unoptimized: process.env.NODE_ENV === 'development',
  },

  // Environment variables exposed to the browser
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_WS_URL: process.env.NEXT_PUBLIC_WS_URL,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  },
};

module.exports = nextConfig;
