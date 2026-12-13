import Link from "next/link";
import { PeriodForm } from "@/features/cycles/period-form";
import { isoDateSchema } from "@/features/cycles/period-schemas";

export const dynamic = "force-dynamic";

interface NewPeriodPageProps {
  // Next.js 16: search params are async.
  searchParams: Promise<{ start?: string | string[] }>;
}

export default async function NewPeriodPage({
  searchParams,
}: NewPeriodPageProps) {
  const params = await searchParams;
  const rawStart = typeof params.start === "string" ? params.start : null;
  // A calendar tap pre-fills the start date; anything malformed is ignored so a
  // hand-edited URL can never put an impossible date in the form.
  const initialStartDate =
    rawStart !== null && isoDateSchema.safeParse(rawStart).success
      ? rawStart
      : undefined;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/dashboard"
          className="inline-flex min-h-11 items-center text-sm font-medium text-ink-muted transition hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ← Home
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          Log a cycle
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Enter the dates and tap a flow level for each day. Leave the end date
          blank if your period is still ongoing.
        </p>
      </div>

      <PeriodForm mode="create" initialStartDate={initialStartDate} />
    </div>
  );
}
