import type { NextConfig } from "next";

// Security headers applied to all routes.
// HSTS is omitted on localhost (detected via NEXT_PUBLIC_APP_URL) to avoid
// accidentally locking the browser to HTTPS on a non-TLS dev server.
function buildSecurityHeaders(): { key: string; value: string }[] {
  // Prefer NODE_ENV as the primary signal — it is always set by Next.js.
  // The NEXT_PUBLIC_APP_URL check is a fallback for environments where NODE_ENV
  // may be production but the app runs locally (e.g. `next start` in CI).
  const isLocalhost =
    process.env.NODE_ENV === "development" ||
    (process.env.NEXT_PUBLIC_APP_URL?.includes("localhost") ?? false);

  const headers: { key: string; value: string }[] = [
    // Prevent the page from being embedded in iframes (clickjacking)
    { key: "X-Frame-Options", value: "DENY" },
    // Prevent MIME type sniffing
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Limit referrer information sent to third parties
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Disable browser features not used by this app
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    // Content Security Policy
    // Notes:
    //   script-src 'unsafe-inline': required by Next.js App Router inline hydration scripts.
    //   script-src 'unsafe-eval' (dev only): Next.js dev server uses webpack's eval devtool
    //     for fast source maps — every module is wrapped in eval(). Production builds do not
    //     use eval; omitting this in production keeps the CSP strict where it matters.
    //   style-src 'unsafe-inline': required by Tailwind CSS utility classes applied at runtime.
    //   connect-src *.supabase.co: Supabase Auth + DB connections (anon key, SSR cookies).
    //   img-src cdn.movieofthenight.com: MOTN CDN for poster/backdrop images.
    {
      key: "Content-Security-Policy",
      value: [
        "default-src 'self'",
        `script-src 'self' 'unsafe-inline'${isLocalhost ? " 'unsafe-eval'" : ""}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://cdn.movieofthenight.com",
        "font-src 'self'",
        "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
        "frame-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "base-uri 'self'",
        "object-src 'none'",
      ].join("; "),
    },
  ];

  if (!isLocalhost) {
    // HTTP Strict Transport Security — 2 years, include subdomains, allow preload
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    });
  }

  return headers;
}

const nextConfig: NextConfig = {
  // PWA manifest served as static file; full service worker in later milestone
  // Images: allow MOTN CDN hostname for poster/backdrop URLs
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.movieofthenight.com",
      },
    ],
  },

  async headers() {
    return [
      {
        // Apply security headers to all routes
        source: "/(.*)",
        headers: buildSecurityHeaders(),
      },
    ];
  },
};

export default nextConfig;
