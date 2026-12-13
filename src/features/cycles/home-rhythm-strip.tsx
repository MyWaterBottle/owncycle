import Link from "next/link";
import { Card } from "@/components/ui/card";
import type { CycleStats } from "@/features/cycles/home-metrics";

function formatDays(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function HomeRhythmStrip({ stats }: { stats: CycleStats }) {
  const items = [
    { label: "Median cycle", value: formatDays(stats.medianCycleLength) },
    { label: "Typical period", value: formatDays(stats.typicalPeriodLength) },
    { label: "Cycles logged", value: String(stats.loggedCount) },
  ];

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Rhythm snapshot
        </h2>
        <Link
          href="/history"
          className="inline-flex min-h-11 items-center text-[13px] font-medium text-ink-muted underline decoration-border-strong underline-offset-4 transition hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          View history
        </Link>
      </div>

      <dl className="mt-2 grid grid-cols-3 gap-2">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex flex-col-reverse rounded-xl border border-border bg-surface-muted px-2 py-2.5 text-center"
          >
            <dt className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
              {item.label}
            </dt>
            <dd className="text-lg font-semibold text-ink tabular-nums">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-2 text-[13px] text-ink-subtle">
        Cycle lengths in days, from your own logged cycles.
      </p>
    </Card>
  );
}
