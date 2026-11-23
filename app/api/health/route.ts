/**
 * GET /api/health
 *
 * Lightweight liveness check used by Vercel, uptime monitors, and CI.
 * Does NOT verify DB connectivity — use /api/ready for a deep check.
 *
 * Returns 200 always (if the serverless function boots, the app is alive).
 */

import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    status: "ok",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
  });
}
