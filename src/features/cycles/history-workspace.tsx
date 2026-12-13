"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { CycleCalendar, flowFillClasses } from "@/features/cycles/cycle-calendar";
import { CycleRhythmChart } from "@/features/cycles/cycle-rhythm-chart";
import {
  diffIsoDaysInclusive,
  enumerateIsoDates,
  formatUtcMonthDay,
} from "@/features/cycles/dates";
import { DeletePeriodButton } from "@/features/cycles/delete-period-button";
import { GapOverrideButton } from "@/features/cycles/gap-override-button";
import { HistoryInsightsStrip } from "@/features/cycles/history-insights-strip";
import {
  computeHistoryInsights,
  extractHistoryYears,
  filterHistoryPeriods,
  groupPeriodsByYear,
} from "@/features/cycles/history-metrics";
import type { CycleEstimateResult, CycleGap } from "@/features/cycles/median";
import { describeLongGap, PeriodList } from "@/features/cycles/period-list";
import type { FlowLevelValue } from "@/features/cycles/period-schemas";
import type { PeriodSummaryDto } from "@/features/cycles/periods";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const CHIP_BASE = `inline-flex min-h-11 items-center justify-center gap-1 rounded-full border px-3 text-sm font-medium tabular-nums transition-colors motion-reduce:transition-none ${FOCUS_RING}`;

function chipClasses(active: boolean): string {
  return `${CHIP_BASE} ${
    active
      ? "border-accent bg-accent-soft text-accent-ink"
      : "border-border bg-surface text-ink-muted hover:bg-surface-muted hover:text-ink"
  }`;
}

const SECONDARY_ROW = `mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`;

/** Text + dots for the inspector strip, so flow is never colour-only. */
const FLOW_DOTS: Record<FlowLevelValue, string> = {
  NO_FLOW: "",
  LIGHT: "•",
  MEDIUM: "••",
  HEAVY: "•••",
};

const FLOW_WORDS: Record<FlowLevelValue, string> = {
  NO_FLOW: "No flow",
  LIGHT: "Light",
  MEDIUM: "Medium",
  HEAVY: "Heavy",
};

const INITIAL_CYCLES_PER_YEAR = 10;

function CycleInspector({
  period,
  gap,
  excludedLongGapPeriodIds,
  onClose,
}: {
  period: PeriodSummaryDto;
  gap: CycleGap | null;
  excludedLongGapPeriodIds: readonly string[];
  onClose: () => void;
}) {
  const lengthDays = period.endDate
    ? diffIsoDaysInclusive(period.startDate, period.endDate)
    : null;
  const flowByDate = new Map(period.days.map((day) => [day.date, day.flowLevel]));
  const dayDates =
    period.endDate !== null
      ? enumerateIsoDates(period.startDate, period.endDate)
      : [...flowByDate.keys()].sort();
  const longGap =
    gap?.isLongGap === true
      ? describeLongGap(gap, period.id, excludedLongGapPeriodIds)
      : null;

  return (
    <Card role="region" aria-label="Selected cycle">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Selected cycle
        </h2>
        {period.hasPrivateNote && (
          <Badge tone="private">Private note · Encrypted at rest</Badge>
        )}
      </div>

      <p className="mt-1 text-base font-semibold text-ink tabular-nums">
        {formatUtcMonthDay(period.startDate)} –{" "}
        {period.endDate ? formatUtcMonthDay(period.endDate) : "Ongoing"}
      </p>
      <p className="text-[13px] text-ink-muted tabular-nums">
        {lengthDays === null
          ? "Ongoing"
          : `${lengthDays} ${lengthDays === 1 ? "day" : "days"} inclusive`}
      </p>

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

      <div className="mt-3 border-t border-border pt-3">
        <p className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
          Day by day
        </p>
        {dayDates.length === 0 ? (
          <p className="mt-1.5 text-[13px] text-ink-subtle">
            No per-day flow logged yet. Edit the cycle to add it.
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {dayDates.map((isoDate) => {
              const flowLevel = flowByDate.get(isoDate) ?? null;
              const label =
                flowLevel === null
                  ? "Had flow"
                  : `${FLOW_DOTS[flowLevel]} ${FLOW_WORDS[flowLevel]}`.trim();
              return (
                <li
                  key={isoDate}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums ${flowFillClasses(flowLevel)}`}
                >
                  {formatUtcMonthDay(isoDate)} · {label}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          href={`/periods/${period.id}/edit`}
          className={buttonClasses("secondary")}
        >
          Edit
        </Link>
        <DeletePeriodButton periodId={period.id} />
        <button
          type="button"
          onClick={onClose}
          className={buttonClasses("ghost")}
        >
          Close
        </button>
      </div>
    </Card>
  );
}

interface HistoryWorkspaceProps {
  periods: PeriodSummaryDto[];
  estimateResult: CycleEstimateResult;
  serverTodayIso: string;
}

export function HistoryWorkspace({
  periods,
  estimateResult,
  serverTodayIso,
}: HistoryWorkspaceProps) {
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{
    isoDate: string;
    nonce: number;
  } | null>(null);

  const [yearFilter, setYearFilter] = useState("ALL");
  const [heavyOnly, setHeavyOnly] = useState(false);
  const [noteOnly, setNoteOnly] = useState(false);
  const [longGapOnly, setLongGapOnly] = useState(false);
  const [openYears, setOpenYears] = useState<Record<string, boolean>>({});
  const [shownByYear, setShownByYear] = useState<Record<string, number>>({});
  const calendarSectionRef = useRef<HTMLDivElement | null>(null);

  const insights = useMemo(
    () => computeHistoryInsights(periods, estimateResult),
    [periods, estimateResult],
  );
  const years = useMemo(() => extractHistoryYears(periods), [periods]);

  const filteredPeriods = useMemo(
    () =>
      filterHistoryPeriods(periods, estimateResult.gaps, {
        year: yearFilter,
        heavyOnly,
        noteOnly,
        longGapOnly,
      }),
    [periods, estimateResult.gaps, yearFilter, heavyOnly, noteOnly, longGapOnly],
  );
  const yearGroups = useMemo(
    () => groupPeriodsByYear(filteredPeriods),
    [filteredPeriods],
  );

  const excludedLongGapPeriodIds = useMemo(
    () => estimateResult.excludedLongGaps.map((gap) => gap.periodId),
    [estimateResult.excludedLongGaps],
  );

  const selectedPeriod =
    periods.find((period) => period.id === selectedPeriodId) ?? null;
  const selectedGap = selectedPeriod
    ? (estimateResult.gaps.find(
        (gap) => gap.toPeriodId === selectedPeriod.id,
      ) ?? null)
    : null;

  const filtersActive =
    yearFilter !== "ALL" || heavyOnly || noteOnly || longGapOnly;
  const groupsByYear = years.length > 1 && yearFilter === "ALL";

  function focusCalendarOn(isoDate: string) {
    setFocusTarget((previous) => ({
      isoDate,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
  }

  function inspectPeriod(periodId: string, scrollToCalendar = false) {
    setSelectedPeriodId(periodId);
    const period = periods.find((candidate) => candidate.id === periodId);
    if (period) {
      focusCalendarOn(period.startDate);
    }
    if (scrollToCalendar && calendarSectionRef.current) {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      calendarSectionRef.current.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "start",
      });
    }
  }

  function handleChartSelect(periodId: string) {
    if (periodId === selectedPeriodId) {
      setSelectedPeriodId(null);
      return;
    }
    // The chart now sits below the list, so bring the inspector into view.
    inspectPeriod(periodId, true);
  }

  function resetFilters() {
    setYearFilter("ALL");
    setHeavyOnly(false);
    setNoteOnly(false);
    setLongGapOnly(false);
  }

  function toggleYear(year: string) {
    setOpenYears((previous) => ({
      ...previous,
      [year]: !(previous[year] ?? (filtersActive || year === years[0])),
    }));
  }

  function showMore(year: string) {
    setShownByYear((previous) => ({
      ...previous,
      [year]: (previous[year] ?? INITIAL_CYCLES_PER_YEAR) + 10,
    }));
  }

  return (
    <div className="space-y-6">
      <HistoryInsightsStrip insights={insights} />

      <div ref={calendarSectionRef} className="scroll-mt-20 space-y-6">
        <CycleCalendar
          periods={periods}
          estimate={estimateResult.estimate}
          serverTodayIso={serverTodayIso}
          title="Cycle calendar"
          subtitle="Tap any logged day to inspect its cycle, or tap an empty past day to log."
          focusTarget={focusTarget}
          onSelectPeriod={setSelectedPeriodId}
        />

        {selectedPeriod && (
          <CycleInspector
            key={selectedPeriod.id}
            period={selectedPeriod}
            gap={selectedGap}
            excludedLongGapPeriodIds={excludedLongGapPeriodIds}
            onClose={() => setSelectedPeriodId(null)}
          />
        )}
      </div>

      <Card>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            All cycles
          </h2>
          <p className="text-[13px] text-ink-muted tabular-nums">
            Showing {filteredPeriods.length} of {periods.length}
          </p>
        </div>

        {years.length > 1 && (
          <div
            role="group"
            aria-label="Filter by year"
            className="mt-3 flex flex-wrap gap-1.5"
          >
            {["ALL", ...years].map((year) => (
              <button
                key={year}
                type="button"
                aria-pressed={yearFilter === year}
                onClick={() => setYearFilter(year)}
                className={chipClasses(yearFilter === year)}
              >
                {year === "ALL" ? "All" : year}
              </button>
            ))}
          </div>
        )}

        <div
          role="group"
          aria-label="Quick filters"
          className="mt-2 flex flex-wrap gap-1.5"
        >
          <button
            type="button"
            aria-pressed={heavyOnly}
            onClick={() => setHeavyOnly((current) => !current)}
            className={chipClasses(heavyOnly)}
          >
            <span aria-hidden="true">•••</span> Heavy flow
          </button>
          <button
            type="button"
            aria-pressed={noteOnly}
            onClick={() => setNoteOnly((current) => !current)}
            className={chipClasses(noteOnly)}
          >
            Private note
          </button>
          <button
            type="button"
            aria-pressed={longGapOnly}
            onClick={() => setLongGapOnly((current) => !current)}
            className={chipClasses(longGapOnly)}
          >
            Long gaps
          </button>
          {filtersActive && (
            <button
              type="button"
              onClick={resetFilters}
              className={buttonClasses("ghost")}
            >
              Reset filters
            </button>
          )}
        </div>

        {filteredPeriods.length === 0 ? (
          <div className="mt-4 rounded-xl border border-border bg-surface-muted px-3.5 py-3">
            <p className="text-sm text-ink-muted">
              No cycles match these filters.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className={`${buttonClasses("secondary")} mt-2`}
            >
              Reset filters
            </button>
          </div>
        ) : groupsByYear ? (
          <div className="mt-4 space-y-4">
            {yearGroups.map((group) => {
              const open =
                openYears[group.year] ??
                (filtersActive || group.year === years[0]);
              const shown =
                shownByYear[group.year] ?? INITIAL_CYCLES_PER_YEAR;
              const visiblePeriods = group.periods.slice(0, shown);
              const remaining = group.periods.length - visiblePeriods.length;

              return (
                <section key={group.year}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggleYear(group.year)}
                    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted px-3.5 py-2 text-left transition hover:bg-surface motion-reduce:transition-none ${FOCUS_RING}`}
                  >
                    <span className="text-sm font-semibold text-ink tabular-nums">
                      {group.year} · {group.periods.length}{" "}
                      {group.periods.length === 1 ? "cycle" : "cycles"}
                    </span>
                    <span className="text-[13px] font-medium text-ink-muted">
                      {open ? "Hide" : "Show"}
                    </span>
                  </button>

                  {open && (
                    <div className="mt-2">
                      <PeriodList
                        periods={visiblePeriods}
                        gaps={estimateResult.gaps}
                        excludedLongGapPeriodIds={excludedLongGapPeriodIds}
                        selectedPeriodId={selectedPeriodId}
                        onInspectPeriod={(id) => inspectPeriod(id, true)}
                      />
                      {remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => showMore(group.year)}
                          className={SECONDARY_ROW}
                        >
                          Show {Math.min(remaining, 10)} more from {group.year}
                        </button>
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <div className="mt-4">
            <PeriodList
              periods={filteredPeriods}
              gaps={estimateResult.gaps}
              excludedLongGapPeriodIds={excludedLongGapPeriodIds}
              selectedPeriodId={selectedPeriodId}
              onInspectPeriod={(id) => inspectPeriod(id, true)}
            />
          </div>
        )}
      </Card>

      {periods.length > 0 && (
        <Disclosure label="Cycle chart">
          <CycleRhythmChart
            periods={periods}
            estimateResult={estimateResult}
            selectedPeriodId={selectedPeriodId}
            onSelectPeriod={handleChartSelect}
          />
        </Disclosure>
      )}
    </div>
  );
}
