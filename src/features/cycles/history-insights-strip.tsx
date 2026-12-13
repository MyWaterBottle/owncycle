import { Card } from "@/components/ui/card";
import type { HistoryInsights } from "@/features/cycles/history-metrics";

function formatDays(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return Number.isInteger(value) ? `${value}d` : `${value.toFixed(1)}d`;
}

interface StatTile {
  label: string;
  value: string;
  detail: string | null;
}

function buildTiles(insights: HistoryInsights): StatTile[] {
  const spread = insights.cycleSpreadDays;
  const heavyDay = insights.commonHeavyDay;

  return [
    {
      label: "Median cycle",
      value: formatDays(insights.medianCycleLength),
      detail: spread === null ? null : `±${spread}d`,
    },
    {
      label: "Typical period",
      value: formatDays(insights.typicalPeriodLength),
      detail: null,
    },
    {
      label: "Heavy flow",
      value: heavyDay ? `Day ${heavyDay.dayNumber}` : "None yet",
      detail: heavyDay
        ? `${heavyDay.cycleCount} ${heavyDay.cycleCount === 1 ? "cycle" : "cycles"}`
        : null,
    },
  ];
}

export function HistoryInsightsStrip({
  insights,
}: {
  insights: HistoryInsights;
}) {
  const tiles = buildTiles(insights);

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Cycle insights
        </h2>
        <p className="text-[13px] text-ink-muted tabular-nums">
          {insights.loggedCount}{" "}
          {insights.loggedCount === 1 ? "cycle" : "cycles"} logged
        </p>
      </div>

      <dl className="mt-2 grid grid-cols-3 gap-2">
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="flex flex-col-reverse rounded-xl border border-border bg-surface-muted px-2 py-2.5 text-center"
          >
            <dt className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
              {tile.label}
            </dt>
            {tile.detail && (
              <dd className="text-[11px] text-ink-subtle tabular-nums">
                {tile.detail}
              </dd>
            )}
            <dd className="text-lg font-semibold text-ink tabular-nums">
              {tile.value}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-2 text-[13px] text-ink-subtle">
        Derived from your logged dates only.
      </p>
    </Card>
  );
}
