import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth, type AuthSession } from "@/lib/auth";

export type ApiSessionResult =
  | { ok: true; session: AuthSession }
  | { ok: false; response: NextResponse };

/**
 * Authoritative Layer 2 check (Defense in Depth): validates the session cookie
 * against PostgreSQL on the server. Never trust proxy/middleware cookie presence alone.
 */
export async function getSession(): Promise<AuthSession | null> {
  return auth.api.getSession({
    headers: await headers(),
  });
}

export async function requireSession(): Promise<AuthSession> {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

/**
 * Pure helper for API route guards so authorization rejection is unit-testable.
 */
export function resolveApiSession(
  session: AuthSession | null,
): ApiSessionResult {
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true, session };
}

export async function requireApiSession(): Promise<ApiSessionResult> {
  const session = await getSession();
  return resolveApiSession(session);
}
