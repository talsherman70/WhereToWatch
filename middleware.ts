/**
 * Edge middleware — runs at Vercel edge before SSR for fast redirects.
 *
 * Checks the provider cookie at the edge so the Node.js runtime never starts
 * for unauthenticated visitors without a provider selection. This eliminates
 * a full DB-backed render cycle for the most common redirect path (FR-001).
 *
 * Runs only on routes that need the provider guard; static assets, API routes,
 * and Next.js internals are excluded via the config matcher below.
 */

import { NextRequest, NextResponse } from "next/server";
import { GUEST_PROVIDERS_COOKIE } from "./src/lib/guest-context";

const GUARDED_PATHS = ["/", "/search", "/watchlist"];

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  if (!GUARDED_PATHS.includes(pathname)) {
    return NextResponse.next();
  }

  const rawCookie = request.cookies.get(GUEST_PROVIDERS_COOKIE)?.value;

  // Cookie absent or empty → redirect to onboarding immediately at edge
  if (!rawCookie || rawCookie.trim() === "" || rawCookie === "[]") {
    const url = request.nextUrl.clone();
    url.pathname = "/onboarding";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match only navigable pages — exclude:
     *   - _next/static (static assets)
     *   - _next/image (image optimization)
     *   - favicon.ico
     *   - api routes (handled by their own auth checks)
     */
    "/((?!_next/static|_next/image|favicon.ico|api/).*)",
  ],
};
