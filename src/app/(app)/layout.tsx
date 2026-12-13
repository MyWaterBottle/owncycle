import type { ReactNode } from "react";
import { AppNav } from "@/features/shell/app-nav";
import { db } from "@/lib/db";
import { requireSession } from "@/lib/session";

/**
 * Authenticated app shell. Every page below `(app)` is rendered inside this
 * layout, so the Layer 2 session check (Postgres, not the cookie) runs once
 * here; each page also exports `dynamic = "force-dynamic"` because it reads
 * per-user data.
 */
export default async function AppLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const session = await requireSession();

  // Count only, and only over the viewer's own rows: no health data is read and
  // no audit event is appended, so navigation can never look like a partner view.
  const linkedOwnerCount = await db.partnerRelationship.count({
    where: { partnerId: session.user.id, revokedAt: null },
  });

  return (
    <div className="min-h-dvh bg-canvas">
      <AppNav
        trackingEnabled={session.user.trackingEnabled !== false}
        hasSharedWithMe={linkedOwnerCount > 0}
      />
      <main className="mx-auto w-full max-w-2xl px-4 pt-5 pb-24 sm:px-6 md:pt-8 md:pb-12">
        {children}
      </main>
    </div>
  );
}
