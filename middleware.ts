/**
 * Edge middleware — runs at Vercel edge before SSR for fast redirects.
 *
 * Two responsibilities:
 *
 * 1. Provider cookie guard (normal operation):
 *    Checks the provider cookie at the edge so the Node.js runtime never starts
 *    for unauthenticated visitors without a provider selection. This eliminates
 *    a full DB-backed render cycle for the most common redirect path (FR-001).
 *
 * 2. Maintenance write-freeze (database cutover only):
 *    When MAINTENANCE_MODE=1 is set in Vercel project environment variables,
 *    all state-mutating API requests (POST/PUT/PATCH/DELETE on user data routes)
 *    are rejected with 503 before reaching the Next.js runtime. This guarantees
 *    zero new writes to the source database during the final sync window.
 *    Remove MAINTENANCE_MODE after cutover completes.
 */

import { NextRequest, NextResponse } from "next/server";
import { GUEST_PROVIDERS_COOKIE } from "./src/lib/guest-context";

const GUARDED_PATHS = ["/", "/search", "/watchlist"];

// Routes that mutate user-owned state — blocked during maintenance write-freeze.
// Read-only GET requests on these paths are NOT blocked.
const WRITE_FREEZE_PREFIXES = ["/api/me", "/api/events"];
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;

  // --- Maintenance write-freeze (cutover window only) ---
  if (process.env.MAINTENANCE_MODE === "1") {
    const isUserDataRoute = WRITE_FREEZE_PREFIXES.some((p) =>
      pathname === p || pathname.startsWith(p + "/")
    );
    if (isUserDataRoute && WRITE_METHODS.has(request.method)) {
      return new NextResponse(
        JSON.stringify({
          error: "Service temporarily unavailable for maintenance",
          retryAfter: 300,
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "300",
          },
        }
      );
    }
  }

  // --- Provider cookie guard (page routes only) ---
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
     * Pages: exclude static assets and Next.js internals.
     * API write-freeze routes: include /api/me/** and /api/events.
     * Other API routes (read-only) are excluded — they handle their own auth.
     */
    "/((?!_next/static|_next/image|favicon.ico|api/).*)",
    "/api/me/:path*",
    "/api/events",
  ],
};
