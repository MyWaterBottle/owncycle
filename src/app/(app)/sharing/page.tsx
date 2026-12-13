import { SharingPanel } from "@/features/sharing/sharing-panel";
import { getSharingOverviewForUser } from "@/features/sharing/invites";
import { getAuditLogForOwner } from "@/features/sharing/audit";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function SharingPage() {
  const session = await requireSession();
  const trackingEnabled = session.user.trackingEnabled !== false;
  const [overview, audit] = await Promise.all([
    getSharingOverviewForUser(session.user.id),
    getAuditLogForOwner(session.user.id),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {trackingEnabled ? "Sharing" : "Shared with you"}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          {trackingEnabled
            ? "Partner sharing is optional and off by default. You control every toggle."
            : "Cycles other people chose to share with you — nothing of your own is tracked here."}
        </p>
      </div>

      <SharingPanel
        initialData={overview}
        initialAudit={audit}
        trackingEnabled={trackingEnabled}
      />
    </div>
  );
}
