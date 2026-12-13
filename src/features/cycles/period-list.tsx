"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { diffIsoDaysInclusive, parseIsoDateToUtc } from "@/features/cycles/dates";
import type { CycleGap } from "@/features/cycles/median";
import type { FlowLevelValue } from "@/features/cycles/period-schemas";
import { DeletePeriodButton } from "./delete-period-button";
import { GapOverrideButton } from "./gap-override-button";
import type { PeriodSummaryDto } from "./periods";

/** Calendar dates are always formatted in UTC so no timezone shifts the day. */
const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const YEAR_FORMATTER = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  timeZone: "UTC",
});

function formatShortDate(iso: string): string {
  const date = parseIsoDateToUtc(iso);
  return date ? SHORT_DATE_FORMATTER.format(date) : iso;
}

function formatYear(iso: string): string {
  const date = parseIsoDateToUtc(iso);
  return date ? YEAR_FORMATTER.format(date) : "";
}

const FLOW_PILL_CLASSES: Record<FlowLevelValue, string> = {
  NO_FLOW:
    "border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  LIGHT: "border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  MEDIUM: "border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  HEAVY: "border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
};

/** Text + dot count, so flow level never relies on color alone. */
const FLOW_DOTS: Record<FlowLevelValue, string> = {
  NO_FLOW: "",
  LIGHT: "•",
  MEDIUM: "••",
  HEAVY: "•••",
};

const FLOW_WORDS: Record<FlowLevelValue, string> = {
  NO_FLOW: "no flow",
  LIGHT: "light",
  MEDIUM: "medium",
  HEAVY: "heavy",
};

const FLOW_ORDER: FlowLevelValue[] = ["HEAVY", "MEDIUM", "LIGHT", "NO_FLOW"];

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function flowPillText(level: FlowLevelValue, count: number): string {
  const dots = FLOW_DOTS[level];
  return dots
    ? `${dots} ${count} ${FLOW_WORDS[level]}`
    : `${count} ${FLOW_WORDS[level]}`;
}

function countFlowLevels(
  days: ReadonlyArray<{ flowLevel: FlowLevelValue | null }>,
): Record<FlowLevelValue, number> {
  const counts: Record<FlowLevelValue, number> = {
    NO_FLOW: 0,
    LIGHT: 0,
    MEDIUM: 0,
    HEAVY: 0,
  };
  for (const day of days) {
    if (day.flowLevel !== null) {
      counts[day.flowLevel] += 1;
    }
  }
  return counts;
}

/**
 * Text for one long gap plus the action the owner can take, if any. An aged-out
 * gap that the owner never confirmed is informational only: keeping it would
 * not change the estimate, so offering "Keep in estimate" would be a lie.
 */
export function describeLongGap(
  gap: CycleGap,
  periodId: string,
  excludedLongGapPeriodIds: readonly string[] | undefined,
): {
  label: string;
  action: { nextIncludeLongGap: boolean; label: string } | null;
} {
  if (gap.includedByOverride) {
    return {
      label: gap.usedInEstimate
        ? `${gap.days}-day gap · Included in estimate`
        : `${gap.days}-day gap · Confirmed (outside recent 6 cycles)`,
      action: { nextIncludeLongGap: false, label: "Exclude gap" },
    };
  }

  const relevant =
    !excludedLongGapPeriodIds || excludedLongGapPeriodIds.includes(periodId);

  if (relevant) {
    return {
      label: `${gap.days}-day gap · Excluded from estimate`,
      action: { nextIncludeLongGap: true, label: "Keep in estimate" },
    };
  }

  return {
    label: `${gap.days}-day gap · Outside recent 6 cycles`,
    action: null,
  };
}

export function PeriodList({
  periods,
  gaps,
  excludedLongGapPeriodIds,
  selectedPeriodId = null,
  onInspectPeriod,
}: {
  periods: PeriodSummaryDto[];
  gaps?: readonly CycleGap[];
  /** Ids the estimate currently reports as excluded long gaps. */
  excludedLongGapPeriodIds?: readonly string[];
  selectedPeriodId?: string | null;
  onInspectPeriod?: (periodId: string) => void;
}) {
  return (
    <ul className="space-y-3">
      {periods.map((period) => {
        const lengthDays = period.endDate
          ? diffIsoDaysInclusive(period.startDate, period.endDate)
          : null;
        const counts = countFlowLevels(period.days);
        const gap = gaps?.find((candidate) => candidate.toPeriodId === period.id);
        const longGap = gap?.isLongGap
          ? describeLongGap(gap, period.id, excludedLongGapPeriodIds)
          : null;
        const selected = period.id === selectedPeriodId;

        return (
          <li
            key={period.id}
            className={`rounded-2xl border bg-surface p-4 sm:p-5 ${
              selected ? "border-accent ring-1 ring-accent" : "border-border"
            }`}
          >
            {onInspectPeriod ? (
              // The row itself selects the cycle: a second "Inspect" button
              // duplicated the tap target and lost the keyboard one.
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onInspectPeriod(period.id)}
                className={`flex min-h-11 w-full items-start justify-between gap-3 rounded-xl py-1 text-left transition-colors motion-reduce:transition-none ${FOCUS_RING} ${
                  selected ? "bg-accent-soft" : "hover:bg-surface-muted"
                }`}
              >
                <span className="min-w-0">
                  <span className="block text-base font-semibold tracking-tight text-ink tabular-nums">
                    {formatShortDate(period.startDate)} –{" "}
                    {period.endDate ? formatShortDate(period.endDate) : "Ongoing"}
                  </span>
                  <span className="mt-0.5 block text-[13px] text-ink-muted tabular-nums">
                    {lengthDays === null
                      ? "Ongoing"
                      : `${lengthDays} ${lengthDays === 1 ? "day" : "days"}`}
                    {" · "}
                    {formatYear(period.startDate)}
                  </span>
                </span>
                <span className="shrink-0 pt-1 text-[11px] font-medium tracking-wider text-ink-muted uppercase">
                  {selected ? "On calendar" : "View"}
                </span>
              </button>
            ) : (
              <>
                <p className="text-base font-semibold tracking-tight text-ink tabular-nums">
                  {formatShortDate(period.startDate)} –{" "}
                  {period.endDate ? formatShortDate(period.endDate) : "Ongoing"}
                </p>
                <p className="mt-0.5 text-[13px] text-ink-muted tabular-nums">
                  {lengthDays === null
                    ? "Ongoing"
                    : `${lengthDays} ${lengthDays === 1 ? "day" : "days"}`}
                  {" · "}
                  {formatYear(period.startDate)}
                </p>
              </>
            )}

            {gap &&
              (longGap ? (
                <div className="mt-2 rounded-xl border border-border bg-surface-muted px-3 py-2.5">
                  <p className="text-[13px] font-medium text-ink-muted tabular-nums">
                    {longGap.label}
                  </p>
                  {longGap.action && (
                    <div className="mt-2">
                      <GapOverrideButton
                        periodId={period.id}
                        nextIncludeLongGap={longGap.action.nextIncludeLongGap}
                        label={longGap.action.label}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2">
                  <span className="inline-flex rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted tabular-nums">
                    {gap.days}-day cycle
                  </span>
                </p>
              ))}

            {FLOW_ORDER.some((level) => counts[level] > 0) && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {FLOW_ORDER.map((level) =>
                  counts[level] > 0 ? (
                    <li
                      key={level}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums ${FLOW_PILL_CLASSES[level]}`}
                    >
                      {flowPillText(level, counts[level])}
                    </li>
                  ) : null,
                )}
              </ul>
            )}

            {period.hasPrivateNote && (
              <div className="mt-2">
                <Badge tone="private">Private note</Badge>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Link
                href={`/periods/${period.id}/edit`}
                className={buttonClasses("secondary")}
              >
                Edit
              </Link>
              <DeletePeriodButton periodId={period.id} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
