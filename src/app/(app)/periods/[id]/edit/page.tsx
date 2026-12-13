import Link from "next/link";
import { notFound } from "next/navigation";
import { DeletePeriodButton } from "@/features/cycles/delete-period-button";
import { PeriodForm } from "@/features/cycles/period-form";
import { periodIdParamSchema } from "@/features/cycles/period-schemas";
import {
  getPeriodForUser,
  PeriodNotFoundError,
  type PeriodDto,
} from "@/features/cycles/periods";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

interface EditPeriodPageProps {
  // Next.js 16: route params are async.
  params: Promise<{ id: string }>;
}

/** Not-found (wrong owner or unknown id) becomes a 404, never a leak. */
async function loadPeriod(userId: string, periodId: string): Promise<PeriodDto> {
  try {
    return await getPeriodForUser(userId, periodId);
  } catch (error) {
    if (error instanceof PeriodNotFoundError) {
      notFound();
    }
    throw error;
  }
}

export default async function EditPeriodPage({ params }: EditPeriodPageProps) {
  const session = await requireSession();
  const { id } = await params;

  const parsedId = periodIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    notFound();
  }

  const period = await loadPeriod(session.user.id, parsedId.data);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/history"
          className="inline-flex min-h-11 items-center text-sm font-medium text-ink-muted transition hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ← History
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          Edit cycle
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Fix a forgotten start or end date, or change the flow level of any day.
        </p>
      </div>

      <PeriodForm mode="edit" period={period} />

      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Delete this cycle
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          This removes the dates, every flow entry, and the private note.
        </p>
        <div className="mt-3">
          <DeletePeriodButton periodId={period.id} />
        </div>
      </section>
    </div>
  );
}
