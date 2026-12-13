import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * Layer 1 (UX optimization ONLY — NOT a security boundary).
 *
 * Optimistically checks whether a Better Auth session cookie is present on
 * protected page routes and redirects obviously logged-out visitors to /login.
 *
 * Real authorization ALWAYS happens on the server against PostgreSQL via
 * requireSession() / requireApiSession() in src/lib/session.ts, because a
 * cookie can be stale/revoked and proxy/middleware checks must never be the
 * sole security gate (see CVE-2025-29927).
 */
export function proxy(request: NextRequest): NextResponse {
  const sessionCookie = getSessionCookie(request);

  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // Match protected UI pages only; API routes return 401 JSON from requireApiSession().
  matcher: [
    "/dashboard/:path*",
    "/history/:path*",
    "/periods/:path*",
    "/sharing/:path*",
    "/account/:path*",
    "/partner/:path*",
  ],
};
