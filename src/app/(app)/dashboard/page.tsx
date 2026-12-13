import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { CycleArcHero } from "@/features/cycles/cycle-arc-hero";
import { CycleCalendar } from "@/features/cycles/cycle-calendar";
import { computeCycleStats } from "@/features/cycles/home-metrics";
import { HomeNudgeCard } from "@/features/cycles/home-nudge-card";
import { HomeRhythmStrip } from "@/features/cycles/home-rhythm-strip";
import { estimateNextCycle } from "@/features/cycles/median";
import { listPeriodsForUser } from "@/features/cycles/periods";
import { getUserTodayIso } from "@/features/cycles/user-today";
import { getSharingOverviewForUser } from "@/features/sharing/invites";
import { hasAnySharingEnabled } from "@/features/sharing/partner-schemas";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const SUMMARY_LINK =
  "flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export default async function DashboardPage() {
  const session = await requireSession();

  // Viewer-only mode (ADR 0017): decide before any period query, so a viewer's
  // request never touches private cycle rows at all.
  if (session.user.trackingEnabled === false) {
    redirect("/sharing");
  }

  const [periods, sharing, todayIso] = await Promise.all([
    listPeriodsForUser(session.user.id),
    getSharingOverviewForUser(session.user.id),
    getUserTodayIso(session.user.id),
  ]);

  const estimateResult = estimateNextCycle(periods);
  const stats = computeCycleStats(periods, estimateResult);
  const hasPeriods = periods.length > 0;

  const linkedCount = sharing.activePartners.length;
  const pendingInviteCount = sharing.pendingInvites.length;
  const sharingViewerCount = sharing.activePartners.filter((partner) =>
    hasAnySharingEnabled(partner.preferences),
  ).length;
  // A row that only says "Off" is noise: the nav already reaches /sharing.
  const showSharingRow = linkedCount > 0 || pendingInviteCount > 0;
  const sharingSummary =
    linkedCount === 0
      ? `${pendingInviteCount} pending invite${pendingInviteCount === 1 ? "" : "s"}`
      : sharingViewerCount === 0
        ? `Linked with ${linkedCount} viewer${linkedCount === 1 ? "" : "s"} · sharing toggles off`
        : `Sharing ON with ${sharingViewerCount} of ${linkedCount} viewer${linkedCount === 1 ? "" : "s"}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Home</h1>
        <p className="mt-1 text-sm text-ink-muted">
          One tap when your period starts or ends. Everything stays on your
          account.
        </p>
      </div>

      <CycleArcHero periods={periods} estimateResult={estimateResult} />

      {hasPeriods && (
        <>
          <HomeNudgeCard periods={periods} estimateResult={estimateResult} />

          <Link href="/periods/new" className={`${buttonClasses("primary")} w-full`}>
            + Log a past cycle
          </Link>

          <HomeRhythmStrip stats={stats} />

          <Disclosure label="Calendar glance">
            <CycleCalendar
              periods={periods}
              estimate={estimateResult.estimate}
              serverTodayIso={todayIso}
              title="Cycle calendar"
              subtitle="Solid days are logged. The dashed window is a median of your own cycles."
            />
          </Disclosure>
        </>
      )}

      {sharing.linkedOwners.length > 0 && (
        <Card tone="shared">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Shared with you
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            You see only what each owner chose to share. Private notes are never
            included.
          </p>
          <ul className="mt-3 space-y-2">
            {sharing.linkedOwners.map((owner) => (
              <li key={owner.id}>
                <Link
                  href={`/partner/${owner.id}`}
                  // A prefetch would render the partner page ahead of the tap and
                  // log a phantom PARTNER_VIEWED_SUMMARY audit event.
                  prefetch={false}
                  className={`${buttonClasses("secondary")} w-full`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="truncate">{owner.ownerDisplayName}</span>
                    <span className="text-ink-muted">Open</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {showSharingRow && (
        <Link href="/sharing" className={SUMMARY_LINK}>
          <span className="font-medium text-ink">Sharing</span>
          <span className="text-right text-ink-muted">{sharingSummary}</span>
        </Link>
      )}
    </div>
  );
}
