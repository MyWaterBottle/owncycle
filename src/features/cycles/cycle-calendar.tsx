"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  DayPicker,
  UI,
  type ClassNames,
  type DayButtonProps,
} from "react-day-picker";
import {
  addIsoDays,
  enumerateIsoDates,
  formatUtcDateToIso,
  formatUtcMonthDay,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";
import type { CycleEstimate } from "@/features/cycles/median";
import {
  MAX_PERIOD_DAYS,
  type FlowLevelValue,
} from "@/features/cycles/period-schemas";

/** The calendar needs only the fields the history page already loads. */
export interface CalendarPeriod {
  id: string;
  startDate: string;
  endDate: string | null;
  days: ReadonlyArray<{ date: string; flowLevel: FlowLevelValue | null }>;
}

export interface CalendarDayInfo {
  periodId: string | null;
  periodStartDate: string | null;
  periodEndDate: string | null;
  periodOngoing: boolean;
  flowLevel: FlowLevelValue | null;
  estimated: boolean;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SECONDARY_LINK = `inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`;

/** Tone key: every logged day gets a fill, `null` (had flow) included. */
type FlowTone = FlowLevelValue | "HAD_FLOW";

/** Apple Health red gradient; logged-day fills that are never colour-only. */
const FLOW_FILL_CLASSES: Record<FlowTone, string> = {
  NO_FLOW:
    "border border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  LIGHT: "border border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  HAD_FLOW: "border border-flow-had-border bg-flow-had-bg text-flow-had-ink",
  MEDIUM:
    "border border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  HEAVY: "border border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
};

/** Fill for a logged day; `null` is the stored "had flow" default. */
export function flowFillClasses(flowLevel: FlowLevelValue | null): string {
  return FLOW_FILL_CLASSES[flowLevel ?? "HAD_FLOW"];
}

const FLOW_PILL_LABELS: Record<FlowTone, string> = {
  NO_FLOW: "No flow",
  LIGHT: "• Light",
  HAD_FLOW: "Had flow",
  MEDIUM: "•• Medium",
  HEAVY: "••• Heavy",
};

/** Announced wording; `NO_FLOW` must never read as "no_flow flow". */
const FLOW_WORDS: Record<FlowTone, string> = {
  NO_FLOW: "no flow",
  LIGHT: "light flow",
  HAD_FLOW: "had flow",
  MEDIUM: "medium flow",
  HEAVY: "heavy flow",
};

const FLOW_DOT_COUNT: Record<FlowTone, number> = {
  NO_FLOW: 0,
  LIGHT: 1,
  HAD_FLOW: 0,
  MEDIUM: 2,
  HEAVY: 3,
};

/** Swatches reuse the fill colours so the legend can never drift from the grid. */
const FLOW_SWATCH_CLASSES: Record<FlowTone, string> = {
  NO_FLOW: "border border-dashed border-flow-none-border bg-flow-none-bg",
  LIGHT: "border border-flow-light-border bg-flow-light-bg",
  HAD_FLOW: "border border-flow-had-border bg-flow-had-bg",
  MEDIUM: "border border-flow-medium-border bg-flow-medium-bg",
  HEAVY: "border border-flow-heavy-border bg-flow-heavy-bg",
};

const LEGEND_TONES: readonly FlowTone[] = [
  "NO_FLOW",
  "LIGHT",
  "HAD_FLOW",
  "MEDIUM",
  "HEAVY",
];

const ESTIMATE_BADGE =
  "rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted";

/** Last calendar day the app accepts (dates.ts enforces the same 1900..2100). */
const MAX_SUPPORTED_ISO_DATE = "2100-12-31";

const LONG_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});

function formatLongDate(iso: string): string {
  const date = parseIsoDateToUtc(iso);
  return date ? LONG_DATE_FORMATTER.format(date) : iso;
}

/** `addIsoDays` throws past 2100; the ongoing cap just stops at the last day. */
function addIsoDaysClamped(isoDate: string, deltaDays: number): string {
  if (!parseIsoDateToUtc(isoDate)) {
    // Unparseable input keeps throwing on the enumeration below, exactly as
    // before: only a valid date that overflows the window is clamped.
    return isoDate;
  }
  try {
    return addIsoDays(isoDate, deltaDays);
  } catch (error) {
    if (error instanceof RangeError) {
      return MAX_SUPPORTED_ISO_DATE;
    }
    throw error;
  }
}

/**
 * Every date the calendar should paint, keyed by `YYYY-MM-DD`. Logged days
 * always win over the estimate so a real entry is never styled as a guess.
 */
export function buildCalendarDayMap(
  periods: readonly CalendarPeriod[],
  estimate: CycleEstimate | null,
  browserTodayIso: string | null,
): Map<string, CalendarDayInfo> {
  const dayMap = new Map<string, CalendarDayInfo>();

  for (const period of periods) {
    const flowByDate = new Map<string, FlowLevelValue | null>();
    for (const day of period.days) {
      flowByDate.set(day.date, day.flowLevel);
    }

    const dates = new Set<string>([period.startDate]);
    if (period.endDate !== null) {
      for (const date of enumerateIsoDates(period.startDate, period.endDate)) {
        dates.add(date);
      }
    } else if (browserTodayIso !== null && browserTodayIso >= period.startDate) {
      // An ongoing period has no stored end, so it is painted through today
      // and never past the same cap the API enforces on an open period.
      // The cap itself can pass 2100, so clamp it to the last supported day.
      const capIso = addIsoDaysClamped(
        period.startDate,
        MAX_PERIOD_DAYS - 1,
      );
      const lastIso = browserTodayIso < capIso ? browserTodayIso : capIso;
      for (const date of enumerateIsoDates(period.startDate, lastIso)) {
        dates.add(date);
      }
    }
    for (const date of flowByDate.keys()) {
      dates.add(date);
    }

    for (const date of dates) {
      dayMap.set(date, {
        periodId: period.id,
        periodStartDate: period.startDate,
        periodEndDate: period.endDate,
        periodOngoing: period.endDate === null,
        flowLevel: flowByDate.get(date) ?? null,
        estimated: false,
      });
    }
  }

  if (estimate) {
    for (const date of enumerateIsoDates(
      estimate.windowStartDate,
      estimate.windowEndDate,
    )) {
      if (dayMap.has(date)) {
        continue;
      }
      dayMap.set(date, {
        periodId: null,
        periodStartDate: null,
        periodEndDate: null,
        periodOngoing: false,
        flowLevel: null,
        estimated: true,
      });
    }
  }

  return dayMap;
}

/**
 * Month the calendar opens on: today's month once today reaches the newest
 * logged cycle, otherwise that cycle's month. Returns a UTC first-of-month so
 * DayPicker never shifts the month.
 */
export function getInitialCalendarMonth(
  periods: readonly CalendarPeriod[],
  todayIso: string | null,
): Date | null {
  const newestStartDate = periods.reduce<string | null>(
    (newest, period) =>
      newest === null || period.startDate > newest ? period.startDate : newest,
    null,
  );

  const today =
    todayIso !== null && parseIsoDateToUtc(todayIso) !== null ? todayIso : null;
  const anchor =
    today !== null && (newestStartDate === null || today >= newestStartDate)
      ? today
      : newestStartDate;

  const date = anchor === null ? null : parseIsoDateToUtc(anchor);
  if (!date) {
    return null;
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

/** Screen-reader text for a day cell: date first, then what was logged. */
export function buildCalendarDayLabel(
  isoDate: string,
  info: CalendarDayInfo | undefined,
): string {
  const label = formatLongDate(isoDate);
  if (!info) {
    return label;
  }
  if (info.flowLevel) {
    return `${label}, ${FLOW_WORDS[info.flowLevel]} logged`;
  }
  if (info.estimated) {
    return `${label}, estimated next period window`;
  }
  // A logged day with no stored row is the default "had flow", not "nothing".
  return info.periodId ? `${label}, ${FLOW_WORDS.HAD_FLOW} logged` : label;
}

const DayMapContext = createContext<ReadonlyMap<string, CalendarDayInfo>>(
  new Map(),
);

const ESTIMATED_DAY =
  "border border-dashed border-accent/70 bg-surface text-ink";
const PLAIN_DAY = "text-ink hover:bg-surface-muted";
const OUTSIDE_PLAIN_DAY = "text-ink-subtle/60 hover:bg-surface-muted";
/** Ink, not accent: the selected ring has to stay visible on every red fill. */
const SELECTED_DAY = "ring-2 ring-ink ring-offset-1";
const TODAY_DAY = "underline decoration-border-strong underline-offset-4";

// Wrapped in Provider by CycleCalendar; keeps one stable component identity so
// DayPicker never remounts (and never drops keyboard focus) between renders.
function CalendarDayButton({
  day,
  modifiers,
  children,
  ...buttonProps
}: DayButtonProps) {
  const dayMap = useContext(DayMapContext);
  const info = dayMap.get(day.isoDate);
  const ref = useRef<HTMLButtonElement>(null);

  // DayPicker moves focus through `tabIndex`; the focused button must own it.
  useEffect(() => {
    if (modifiers.focused) {
      ref.current?.focus();
    }
  }, [modifiers.focused]);

  const toneClasses = info
    ? info.estimated
      ? ESTIMATED_DAY
      : flowFillClasses(info.flowLevel)
    : day.outside
      ? OUTSIDE_PLAIN_DAY
      : PLAIN_DAY;

  const dots =
    info && !info.estimated
      ? FLOW_DOT_COUNT[info.flowLevel ?? "HAD_FLOW"]
      : 0;

  return (
    <button
      {...buttonProps}
      ref={ref}
      className={`inline-flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-xl text-sm font-medium tabular-nums transition-colors motion-reduce:transition-none ${FOCUS_RING} ${toneClasses} ${
        modifiers.selected ? SELECTED_DAY : ""
      } ${modifiers.today ? TODAY_DAY : ""}`}
    >
      <span className="leading-none">{children}</span>
      {dots > 0 && (
        <span aria-hidden="true" className="flex items-center gap-0.5">
          {Array.from({ length: dots }).map((_, index) => (
            <span key={index} className="h-1 w-1 rounded-full bg-current" />
          ))}
        </span>
      )}
    </button>
  );
}

const CALENDAR_CLASS_NAMES: Partial<ClassNames> = {
  [UI.Root]: "w-full text-ink",
  [UI.Months]: "w-full",
  [UI.Month]: "flex flex-wrap items-center justify-between gap-1",
  [UI.MonthCaption]: "flex-1 text-center",
  [UI.CaptionLabel]: "text-sm font-semibold tracking-tight text-ink tabular-nums",
  [UI.PreviousMonthButton]: `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface text-ink-muted transition hover:bg-surface-muted hover:text-ink aria-disabled:opacity-40 motion-reduce:transition-none ${FOCUS_RING}`,
  [UI.NextMonthButton]: `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface text-ink-muted transition hover:bg-surface-muted hover:text-ink aria-disabled:opacity-40 motion-reduce:transition-none ${FOCUS_RING}`,
  [UI.Chevron]: "h-4 w-4 fill-current",
  [UI.MonthGrid]: "w-full border-collapse",
  [UI.Weekdays]: "grid grid-cols-7",
  [UI.Weekday]:
    "pb-1 text-center text-[11px] font-medium uppercase tracking-wider text-ink-subtle",
  [UI.Weeks]: "grid gap-1",
  [UI.Week]: "grid grid-cols-7",
  [UI.Day]: "p-0.5 text-center",
  [UI.DayButton]:
    "inline-flex min-h-11 w-full items-center justify-center rounded-xl text-sm font-medium tabular-nums",
};

const CALENDAR_COMPONENTS = { DayButton: CalendarDayButton };

// WHY local time, not UTC: docs/architecture.md's Date & Timezone contract says
// "today" is the visitor's own calendar day; a UTC clock would shift it for them.
function getBrowserTodayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function subscribeToNothing(): () => void {
  return () => {};
}

const LEGEND_CHIP =
  "inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted";

/** Compact swatch + label chips: the grid's red gradient explained in words. */
function FlowLegend() {
  return (
    <ul aria-label="Flow legend" className="mt-3 flex flex-wrap gap-1.5">
      {LEGEND_TONES.map((tone) => (
        <li key={tone} className={LEGEND_CHIP}>
          <span
            aria-hidden="true"
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${FLOW_SWATCH_CLASSES[tone]}`}
          />
          {FLOW_PILL_LABELS[tone]}
        </li>
      ))}
      <li className={LEGEND_CHIP}>
        <span
          aria-hidden="true"
          className="h-2.5 w-2.5 shrink-0 rounded-full border border-dashed border-accent/70 bg-surface"
        />
        Estimate
      </li>
    </ul>
  );
}

interface CycleCalendarProps {
  periods: readonly CalendarPeriod[];
  estimate: CycleEstimate | null;
  /** Today in the user's saved timezone, resolved on the server. */
  serverTodayIso: string;
  title?: string;
  subtitle?: string;
  /** External "show me this cycle" request; `nonce` makes repeats re-trigger. */
  focusTarget?: { isoDate: string; nonce: number } | null;
  /** Fires only on a real tap, never when `focusTarget` moves the selection. */
  onSelectPeriod?: (periodId: string | null) => void;
}

export function CycleCalendar({
  periods,
  estimate,
  serverTodayIso,
  title = "Calendar",
  subtitle,
  focusTarget = null,
  onSelectPeriod,
}: CycleCalendarProps) {
  // Same date the server painted is the hydration snapshot, so the first client
  // render cannot disagree with it; after hydration the device clock takes over.
  const browserTodayIso = useSyncExternalStore<string>(
    subscribeToNothing,
    getBrowserTodayIso,
    () => serverTodayIso,
  );

  const dayMap = useMemo(
    () => buildCalendarDayMap(periods, estimate, browserTodayIso),
    [periods, estimate, browserTodayIso],
  );

  // Reactive on purpose: travelling into a new month re-anchors the grid, while
  // an explicit navigation below still wins for the life of the mount.
  const initialMonth = useMemo(
    () => getInitialCalendarMonth(periods, browserTodayIso),
    [periods, browserTodayIso],
  );

  // `null` follows the anchor the server painted; after the owner navigates the
  // month is controlled, so the caption and `shownMonthIso` can never diverge.
  const [visibleMonth, setVisibleMonth] = useState<Date | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(undefined);

  const focusNonce = focusTarget?.nonce ?? null;
  const focusIsoDate = focusTarget?.isoDate ?? null;
  const [handledFocusNonce, setHandledFocusNonce] = useState<number | null>(
    null,
  );

  // React's "adjust state when a prop changes" pattern, not an effect: DayPicker
  // owns internal keyboard focus, so a remount (via `key`) would drop it, and a
  // synchronous effect setState would trigger a cascading render. The condition
  // converges after one render because the nonce is recorded as handled.
  if (focusNonce !== null && focusNonce !== handledFocusNonce) {
    setHandledFocusNonce(focusNonce);
    const target = focusIsoDate ? parseIsoDateToUtc(focusIsoDate) : null;
    if (target) {
      setVisibleMonth(
        new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), 1)),
      );
      setSelectedDate(target);
    }
  }

  function handleSelectDate(date: Date | undefined) {
    setSelectedDate(date);
    onSelectPeriod?.(
      date ? (dayMap.get(formatUtcDateToIso(date))?.periodId ?? null) : null,
    );
  }

  const today = parseIsoDateToUtc(browserTodayIso) ?? undefined;

  const selectedIso = selectedDate ? formatUtcDateToIso(selectedDate) : null;
  const selectedInfo = selectedIso ? (dayMap.get(selectedIso) ?? null) : null;

  const estimateMonthIso = estimate?.windowStartDate.slice(0, 7) ?? null;
  const shownMonthIso = visibleMonth
    ? formatUtcDateToIso(visibleMonth).slice(0, 7)
    : initialMonth
      ? formatUtcDateToIso(initialMonth).slice(0, 7)
      : null;
  const canJumpToEstimate =
    estimateMonthIso !== null && estimateMonthIso !== shownMonthIso;

  const labels = useMemo(
    () => ({
      labelDayButton: (date: Date) => {
        const iso = formatUtcDateToIso(date);
        return buildCalendarDayLabel(iso, dayMap.get(iso));
      },
    }),
    [dayMap],
  );

  function jumpToEstimate() {
    if (!estimate) return;
    const month = parseIsoDateToUtc(estimate.windowStartDate);
    if (month) {
      setVisibleMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1)));
    }
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          {title}
        </h2>
        {canJumpToEstimate && (
          <button
            type="button"
            onClick={jumpToEstimate}
            className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`}
          >
            Jump to estimate
          </button>
        )}
      </div>

      {subtitle && (
        <p className="mt-1 text-[13px] text-ink-muted">{subtitle}</p>
      )}

      <div className="mt-3">
        <DayMapContext.Provider value={dayMap}>
          <DayPicker
            mode="single"
            required
            selected={selectedDate}
            onSelect={handleSelectDate}
            timeZone="UTC"
            today={today}
            month={visibleMonth ?? initialMonth ?? undefined}
            onMonthChange={setVisibleMonth}
            showOutsideDays
            fixedWeeks
            navLayout="around"
            classNames={CALENDAR_CLASS_NAMES}
            components={CALENDAR_COMPONENTS}
            labels={labels}
            aria-label="Logged cycles and the estimated next window"
          />
        </DayMapContext.Provider>
      </div>

      <FlowLegend />

      <div className="mt-3 rounded-xl border border-border bg-surface-muted p-3.5">
        {selectedIso === null ? (
          <p className="text-sm text-ink-muted">
            Tap a day to see what was logged.
          </p>
        ) : (
          <>
            <p className="text-sm font-medium text-ink tabular-nums">
              {formatLongDate(selectedIso)}
            </p>

            {selectedInfo?.periodId ? (
              <p
                className={`mt-2 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${FLOW_FILL_CLASSES[selectedInfo.flowLevel ?? "HAD_FLOW"]}`}
              >
                {FLOW_PILL_LABELS[selectedInfo.flowLevel ?? "HAD_FLOW"]}
              </p>
            ) : (
              <>
                <p className="mt-2 text-sm text-ink-muted">
                  {selectedInfo?.estimated
                    ? "Estimated next period window"
                    : "No cycle logged on this day"}
                </p>
                {selectedIso <= browserTodayIso ? (
                  <Link
                    href={`/periods/new?start=${selectedIso}`}
                    className={`${SECONDARY_LINK} mt-2`}
                  >
                    Log cycle starting {formatUtcMonthDay(selectedIso)}
                  </Link>
                ) : !selectedInfo?.estimated ? (
                  <p className="mt-2 text-[13px] text-ink-subtle">
                    Future date — log it once it starts.
                  </p>
                ) : null}
              </>
            )}

            {selectedInfo?.estimated && (
              <p className={`mt-2 ${ESTIMATE_BADGE} inline-flex`}>
                Estimate · Not medical advice
              </p>
            )}

            {selectedInfo?.periodId && selectedInfo.periodStartDate && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] text-ink-muted tabular-nums">
                  Cycle {formatUtcMonthDay(selectedInfo.periodStartDate)} –{" "}
                  {selectedInfo.periodOngoing
                    ? "Ongoing"
                    : formatUtcMonthDay(
                        selectedInfo.periodEndDate ?? selectedInfo.periodStartDate,
                      )}
                </p>
                <Link
                  href={`/periods/${selectedInfo.periodId}/edit`}
                  className={SECONDARY_LINK}
                >
                  Edit cycle
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
