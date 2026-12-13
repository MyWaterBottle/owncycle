"use client";

import { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { formatUtcMonthDay } from "@/features/cycles/dates";
import {
  buildRhythmBars,
  type RhythmBar,
} from "@/features/cycles/history-metrics";
import type { CycleEstimateResult } from "@/features/cycles/median";
import type { PeriodSummaryDto } from "@/features/cycles/periods";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Viewport geometry for one row; bars scale by their day count. */
const CHART_WIDTH = 200;
const CHART_HEIGHT = 18;
const BAR_Y = 5;
const BAR_HEIGHT = 8;

function widthForDays(days: number, scaleMaxDays: number): number {
  if (scaleMaxDays <= 0) {
    return 0;
  }
  return Math.min(Math.max((days / scaleMaxDays) * CHART_WIDTH, 0), CHART_WIDTH);
}

function readoutForBar(bar: RhythmBar): string {
  if (bar.cycleGapDays !== null) {
    return bar.isLongGap ? `${bar.cycleGapDays}d · gap` : `${bar.cycleGapDays}d`;
  }
  if (bar.isOngoing) {
    return "Ongoing";
  }
  if (bar.periodLengthDays !== null) {
    return `${bar.periodLengthDays}d · latest`;
  }
  return "—";
}

interface CycleRhythmChartProps {
  periods: readonly PeriodSummaryDto[];
  estimateResult: CycleEstimateResult;
  selectedPeriodId: string | null;
  onSelectPeriod: (periodId: string) => void;
}

export function CycleRhythmChart({
  periods,
  estimateResult,
  selectedPeriodId,
  onSelectPeriod,
}: CycleRhythmChartProps) {
  const [expanded, setExpanded] = useState(false);

  const chart = useMemo(
    () => buildRhythmBars(periods, estimateResult),
    [periods, estimateResult],
  );

  const visibleBars = expanded ? chart.bars : chart.bars.slice(0, 6);
  const canExpand = chart.bars.length > 6;
  const medianX =
    chart.medianCycleLength === null
      ? null
      : widthForDays(chart.medianCycleLength, chart.scaleMaxDays);

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Cycle rhythm
        </h2>
        <p className="text-[13px] text-ink-muted tabular-nums">
          Last {chart.bars.length} {chart.bars.length === 1 ? "cycle" : "cycles"}
        </p>
      </div>
      <p className="mt-1 text-[13px] text-ink-muted">
        Bar length is days from one start to the next. Tap a row to inspect that
        cycle.
      </p>

      <ul className="mt-3 space-y-1">
        {visibleBars.map((bar) => {
          const selected = bar.periodId === selectedPeriodId;
          const readout = readoutForBar(bar);
          const cycleWidth =
            bar.cycleGapDays === null
              ? 0
              : widthForDays(bar.cycleGapDays, chart.scaleMaxDays);
          const periodWidth =
            bar.periodLengthDays === null
              ? 0
              : widthForDays(bar.periodLengthDays, chart.scaleMaxDays);
          const showDashedCap = bar.isCapped || bar.isLongGap;
          const capX = Math.min(Math.max(cycleWidth - 1, 0), CHART_WIDTH - 1);

          return (
            <li key={bar.periodId}>
              <button
                type="button"
                aria-pressed={selected}
                aria-label={`Cycle starting ${formatUtcMonthDay(bar.startDate)}: ${readout}`}
                onClick={() => onSelectPeriod(bar.periodId)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-1 text-left transition-colors motion-reduce:transition-none ${FOCUS_RING} ${
                  selected
                    ? "bg-accent-soft ring-1 ring-accent"
                    : "hover:bg-surface-muted"
                }`}
              >
                <span className="w-14 shrink-0 text-[13px] text-ink-muted tabular-nums">
                  {formatUtcMonthDay(bar.startDate)}
                </span>

                <svg
                  viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  focusable="false"
                  className="h-4 w-full"
                >
                  <rect
                    x="0"
                    y={BAR_Y - 1}
                    width={CHART_WIDTH}
                    height={BAR_HEIGHT + 2}
                    rx="5"
                    fill="currentColor"
                    className="text-border"
                  />
                  {cycleWidth > 0 && (
                    <rect
                      x="0"
                      y={BAR_Y}
                      width={cycleWidth}
                      height={BAR_HEIGHT}
                      rx="4"
                      fill="currentColor"
                      className="text-border-strong"
                    />
                  )}
                  {periodWidth > 0 && (
                    <rect
                      x="0"
                      y={BAR_Y}
                      width={periodWidth}
                      height={BAR_HEIGHT}
                      rx="4"
                      fill="currentColor"
                      stroke="currentColor"
                      strokeWidth={bar.isOngoing ? 1 : 0}
                      strokeDasharray={bar.isOngoing ? "3 2" : undefined}
                      className={
                        bar.isOngoing ? "text-accent/50" : "text-accent"
                      }
                    />
                  )}
                  {showDashedCap && cycleWidth > 0 && (
                    <line
                      x1={capX}
                      x2={capX}
                      y1={BAR_Y - 1}
                      y2={BAR_Y + BAR_HEIGHT + 1}
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray="2 2"
                      className="text-ink-subtle"
                    />
                  )}
                  {medianX !== null && (
                    <line
                      x1={medianX}
                      x2={medianX}
                      y1="1"
                      y2={CHART_HEIGHT - 1}
                      stroke="currentColor"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                      className="text-ink-subtle"
                    />
                  )}
                </svg>

                <span className="w-20 shrink-0 text-right text-[13px] font-medium text-ink tabular-nums">
                  {readout}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {canExpand && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={`mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`}
        >
          {expanded ? "Show last 6" : "Show last 12"}
        </button>
      )}

      <p className="mt-2 text-[13px] text-ink-subtle">
        Filled bar: period days · grey bar: full cycle
        {chart.medianCycleLength !== null ? " · dashed line: your median" : ""}.
      </p>
    </Card>
  );
}
