import type { NextConfig } from "next";

// Content-Security-Policy for the web frontend.
//
// connect-src uses the broad `https: wss:` scheme because NEXT_PUBLIC_API_URL,
// NEXT_PUBLIC_WS_URL and NEXT_PUBLIC_SUPABASE_URL are environment-specific;
// hardcoding hosts here would break every deploy that changes the backend domain.
//
// script-src and style-src include 'unsafe-inline' because Next.js App Router
// injects inline <script> tags for server-to-client data hydration and uses
// inline styles. A nonce-based strict CSP requires middleware and is tracked
// separately (see handoff notes).
// img-src allows any https image: avatars can be any https URL (Google
// profile photos, admin-set URLs) and badges/icons load from third-party CDNs.
// Images can't execute script, so the broad source is low risk.
//
// `next dev` evaluates modules for React Refresh, so 'unsafe-eval' is added
// in development only; production builds don't need it. Development also
// talks to a local backend over plain http/ws (NEXT_PUBLIC_API_URL defaults to
// http://localhost:3001, and the WebSocket URL is derived from it), which the
// https:/wss: sources would block. 127.0.0.1 is the same loopback host; a local
// live server is addressed that way so the dev access_token cookie (host-only on
// "localhost") does not reach it, matching production where it is another host.
const isDev = process.env.NODE_ENV !== 'production'
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' https: wss:${isDev ? ' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "frame-ancestors 'none'",
  "worker-src 'self' blob:",
].join('; ')

const securityHeaders = [
  // Clickjacking — belt-and-suspenders alongside frame-ancestors in the CSP
  { key: 'X-Frame-Options', value: 'DENY' },
  // MIME-type sniffing
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Referrer — send origin only on cross-origin requests
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Permissions — disable features this app does not need
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  },
  { key: 'Content-Security-Policy', value: CSP },
]

const nextConfig: NextConfig = {
  // dompurify is browser-only (uses window/document); exclude from the SSR bundle
  serverExternalPackages: ['dompurify'],

  async headers() {
    return [
      {
        // Apply to every route served by Next.js
        source: '/(.*)',
        headers: securityHeaders,
      },
    ]
  },

  async rewrites() {
    if (process.env.NODE_ENV === "production") return [];
    const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:3001";
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND_URL}/:path*`,
      },
    ];
  },
};

export default nextConfig;
