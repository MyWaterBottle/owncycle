import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { HistoryWorkspace } from "@/features/cycles/history-workspace";
import { estimateNextCycle } from "@/features/cycles/median";
import { listPeriodsForUser } from "@/features/cycles/periods";
import { getUserTodayIso } from "@/features/cycles/user-today";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const session = await requireSession();
  // listPeriodsForUser returns newest start date first.
  const [periods, todayIso] = await Promise.all([
    listPeriodsForUser(session.user.id),
    getUserTodayIso(session.user.id),
  ]);
  const estimateResult = estimateNextCycle(periods);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          History
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Cycles you have logged, newest first. Only you can see this list.
        </p>
      </div>

      {periods.length === 0 ? (
        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            No cycles logged yet
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Add a cycle that already ended, including per-day flow levels, in one
            form. Nothing is shared with anyone.
          </p>
          <Link
            href="/periods/new"
            className={`${buttonClasses("primary")} mt-4 w-full`}
          >
            Log your first cycle
          </Link>
        </section>
      ) : (
        <>
          <Link
            href="/periods/new"
            className={`${buttonClasses("secondary")} w-full`}
          >
            + Log a past cycle
          </Link>

          <HistoryWorkspace
            periods={periods}
            estimateResult={estimateResult}
            serverTodayIso={todayIso}
          />
        </>
      )}
    </div>
  );
}
