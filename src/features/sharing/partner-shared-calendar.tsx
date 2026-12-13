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
import {
  DayPicker,
  UI,
  type ClassNames,
  type DayButtonProps,
} from "react-day-picker";
import {
  formatUtcDateToIso,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";
import type { FlowLevelValue } from "@/features/cycles/period-schemas";
import type { PartnerDetailPeriodDto } from "@/features/sharing/partner";
import {
  buildPartnerCalendarDayMap,
  getPartnerCalendarInitialMonth,
  type PartnerCalendarDayInfo,
  type PartnerEstimateRange,
} from "@/features/sharing/partner-view-metrics";

interface PartnerSharedCalendarProps {
  periods: readonly PartnerDetailPeriodDto[];
  /** Passed only when the owner actually shared an estimate. */
  estimate: PartnerEstimateRange | null;
  includeFlow: boolean;
  /** Today in the viewer's saved timezone, resolved on the server. */
  serverTodayIso: string;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type FlowTone = FlowLevelValue | "HAD_FLOW";

/** Apple Health red gradient; every fill still carries a text label. */
const FLOW_FILL_CLASSES: Record<FlowTone, string> = {
  NO_FLOW:
    "border border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  HAD_FLOW: "border border-flow-had-border bg-flow-had-bg text-flow-had-ink",
  LIGHT: "border border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  MEDIUM:
    "border border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  HEAVY: "border border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
};

const FLOW_SWATCH_CLASSES: Record<FlowTone, string> = {
  NO_FLOW: "border border-dashed border-flow-none-border bg-flow-none-bg",
  HAD_FLOW: "border border-flow-had-border bg-flow-had-bg",
  LIGHT: "border border-flow-light-border bg-flow-light-bg",
  MEDIUM: "border border-flow-medium-border bg-flow-medium-bg",
  HEAVY: "border border-flow-heavy-border bg-flow-heavy-bg",
};

const FLOW_PILL_LABELS: Record<FlowTone, string> = {
  NO_FLOW: "No flow",
  HAD_FLOW: "Had flow",
  LIGHT: "• Light",
  MEDIUM: "•• Medium",
  HEAVY: "••• Heavy",
};

const FLOW_WORDS: Record<FlowTone, string> = {
  NO_FLOW: "no flow",
  HAD_FLOW: "had flow",
  LIGHT: "light flow",
  MEDIUM: "medium flow",
  HEAVY: "heavy flow",
};

const FLOW_DOT_COUNT: Record<FlowTone, number> = {
  NO_FLOW: 0,
  HAD_FLOW: 0,
  LIGHT: 1,
  MEDIUM: 2,
  HEAVY: 3,
};

const LEGEND_TONES: readonly FlowTone[] = [
  "NO_FLOW",
  "LIGHT",
  "HAD_FLOW",
  "MEDIUM",
  "HEAVY",
];

const SHARED_DAY = "border border-shared-border bg-shared-soft text-shared";
const ESTIMATED_DAY = "border border-dashed border-shared-border bg-surface text-ink";
const PLAIN_DAY = "text-ink hover:bg-surface-muted";
const OUTSIDE_PLAIN_DAY = "text-ink-subtle/60 hover:bg-surface-muted";
/** Ink, not shared, so the ring stays visible on every red fill. */
const SELECTED_DAY = "ring-2 ring-ink ring-offset-1";
const TODAY_DAY = "underline decoration-border-strong underline-offset-4";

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

function flowTone(info: PartnerCalendarDayInfo): FlowTone {
  return info.flowLevel ?? "HAD_FLOW";
}

function dayLabel(isoDate: string, info: PartnerCalendarDayInfo | undefined): string {
  const label = formatLongDate(isoDate);
  if (!info) return label;
  if (info.estimated) return `${label}, estimated next period window`;
  if (info.flowLevel) return `${label}, ${FLOW_WORDS[info.flowLevel]} shared`;
  return `${label}, shared period day`;
}

// WHY local time, not UTC: "today" is the viewer's own calendar day; a UTC
// clock would highlight the wrong cell for most of the world.
function getBrowserTodayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function subscribeToNothing(): () => void {
  return () => {};
}

interface DayContextValue {
  dayMap: ReadonlyMap<string, PartnerCalendarDayInfo>;
  includeFlow: boolean;
}

const DayContext = createContext<DayContextValue>({
  dayMap: new Map(),
  includeFlow: false,
});

// One stable component identity so DayPicker never remounts and never drops
// keyboard focus between renders.
function SharedDayButton({
  day,
  modifiers,
  children,
  ...buttonProps
}: DayButtonProps) {
  const { dayMap, includeFlow } = useContext(DayContext);
  const info = dayMap.get(day.isoDate);
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (modifiers.focused) {
      ref.current?.focus();
    }
  }, [modifiers.focused]);

  const toneClasses = info
    ? info.estimated
      ? ESTIMATED_DAY
      : includeFlow
        ? FLOW_FILL_CLASSES[flowTone(info)]
        : SHARED_DAY
    : day.outside
      ? OUTSIDE_PLAIN_DAY
      : PLAIN_DAY;

  const dots =
    info && !info.estimated && includeFlow ? FLOW_DOT_COUNT[flowTone(info)] : 0;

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

const CALENDAR_COMPONENTS = { DayButton: SharedDayButton };

const LEGEND_CHIP =
  "inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted";

export function PartnerSharedCalendar({
  periods,
  estimate,
  includeFlow,
  serverTodayIso,
}: PartnerSharedCalendarProps) {
  // The server-supplied date is the hydration snapshot, so the first client
  // render matches the painted grid instead of repainting a month over.
  const todayIso = useSyncExternalStore<string>(
    subscribeToNothing,
    getBrowserTodayIso,
    () => serverTodayIso,
  );

  const dayMap = useMemo(
    () => buildPartnerCalendarDayMap(periods, estimate, includeFlow, todayIso),
    [periods, estimate, includeFlow, todayIso],
  );

  // Reactive on purpose: a new month of travel re-anchors the grid; an explicit
  // month change below still wins for the life of the mount.
  const initialMonth = useMemo(
    () => getPartnerCalendarInitialMonth(periods, todayIso),
    [periods, todayIso],
  );

  const [visibleMonth, setVisibleMonth] = useState<Date | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(undefined);

  const contextValue = useMemo(
    () => ({ dayMap, includeFlow }),
    [dayMap, includeFlow],
  );

  const labels = useMemo(
    () => ({
      labelDayButton: (date: Date) => {
        const iso = formatUtcDateToIso(date);
        return dayLabel(iso, dayMap.get(iso));
      },
    }),
    [dayMap],
  );

  const today = parseIsoDateToUtc(todayIso) ?? undefined;

  const selectedIso = selectedDate ? formatUtcDateToIso(selectedDate) : null;
  const selectedInfo = selectedIso ? (dayMap.get(selectedIso) ?? null) : null;

  return (
    <div>
      <DayContext.Provider value={contextValue}>
        <DayPicker
          mode="single"
          required
          selected={selectedDate}
          onSelect={setSelectedDate}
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
          aria-label="Cycles shared with you and the estimated next window"
        />
      </DayContext.Provider>

      <ul aria-label="Calendar legend" className="mt-3 flex flex-wrap gap-1.5">
        {includeFlow ? (
          <>
            {LEGEND_TONES.map((tone) => (
              <li key={tone} className={LEGEND_CHIP}>
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${FLOW_SWATCH_CLASSES[tone]}`}
                />
                {FLOW_PILL_LABELS[tone]}
              </li>
            ))}
            {estimate && (
              <li className={LEGEND_CHIP}>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-dashed border-shared-border bg-surface"
                />
                Estimated window
              </li>
            )}
          </>
        ) : (
          <>
            <li className={LEGEND_CHIP}>
              <span
                aria-hidden="true"
                className="h-2.5 w-2.5 shrink-0 rounded-full border border-shared-border bg-shared-soft"
              />
              Logged period
            </li>
            {estimate && (
              <li className={LEGEND_CHIP}>
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-dashed border-shared-border bg-surface"
                />
                Estimated window
              </li>
            )}
          </>
        )}
      </ul>

      <div className="mt-3 rounded-xl border border-border bg-surface-muted p-3.5">
        {selectedIso === null ? (
          <p className="text-sm text-ink-muted">
            Tap a day to see what was shared.
          </p>
        ) : (
          <>
            <p className="text-sm font-medium text-ink tabular-nums">
              {formatLongDate(selectedIso)}
            </p>

            {selectedInfo?.estimated ? (
              <p className="mt-2 text-sm text-ink-muted">
                Estimated next period window
              </p>
            ) : selectedInfo ? (
              includeFlow ? (
                <p
                  className={`mt-2 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${FLOW_FILL_CLASSES[flowTone(selectedInfo)]}`}
                >
                  {FLOW_PILL_LABELS[flowTone(selectedInfo)]}
                </p>
              ) : (
                <p className="mt-2 text-sm text-ink-muted">Shared period day</p>
              )
            ) : (
              <p className="mt-2 text-sm text-ink-muted">
                No shared cycle on this day
              </p>
            )}

            {selectedInfo?.estimated && (
              <p className="mt-2 text-[13px] text-ink-subtle">
                Estimate · Not medical advice
              </p>
            )}
          </>
        )}
      </div>

      {selectedIso !== null && !includeFlow && selectedInfo && !selectedInfo.estimated && (
        <p className="mt-2 text-[13px] text-ink-subtle">
          Flow levels are not shared, so only the logged days appear.
        </p>
      )}
    </div>
  );
}
