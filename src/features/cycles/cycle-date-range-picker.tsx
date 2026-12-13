"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DayPicker,
  UI,
  type ClassNames,
  type DateRange,
  type DayButtonProps,
} from "react-day-picker";
import {
  diffIsoDaysInclusive,
  formatUtcDateToIso,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";
import type { FlowLevelValue } from "@/features/cycles/period-schemas";

/** The form's date pair. An empty `endDate` means "no end yet". */
export interface DateSelection {
  startDate: string;
  endDate: string;
}

export interface SelectionPreset extends DateSelection {
  isOngoing: boolean;
}

export interface SelectionSummary {
  startLabel: string;
  endLabel: string;
  durationLabel: string;
}

const MS_PER_DAY = 86_400_000;

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Always UTC: a calendar date must never shift with the visitor's zone. */
const DATE_LABEL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

export function formatIsoDateLabel(iso: string): string | null {
  const date = parseIsoDateToUtc(iso);
  return date ? DATE_LABEL_FORMATTER.format(date) : null;
}

/** Day arithmetic on UTC midnights; `null` when the input date is invalid. */
export function shiftIsoDays(iso: string, days: number): string | null {
  const date = parseIsoDateToUtc(iso);
  if (!date) return null;
  return formatUtcDateToIso(new Date(date.getTime() + days * MS_PER_DAY));
}

/** One tap for "my period started today": the end stays open. */
export function presetStartedToday(todayIso: string): SelectionPreset | null {
  if (parseIsoDateToUtc(todayIso) === null) return null;
  return { startDate: todayIso, endDate: "", isOngoing: true };
}

/** One tap for a 5-day period ending today, so the start is today minus 4. */
export function presetLastFiveDays(todayIso: string): SelectionPreset | null {
  const startDate = shiftIsoDays(todayIso, -4);
  if (startDate === null) return null;
  return { startDate, endDate: todayIso, isOngoing: false };
}

/** Maps a DayPicker range onto the form's `YYYY-MM-DD` strings. */
export function isoSelectionFromRange(
  range: DateRange | undefined,
): DateSelection | null {
  if (!range?.from) return null;
  return {
    startDate: formatUtcDateToIso(range.from),
    endDate: range.to ? formatUtcDateToIso(range.to) : "",
  };
}

function describeDuration(
  startDate: string,
  endDate: string,
  isOngoing: boolean,
): string {
  if (parseIsoDateToUtc(startDate) === null) return "No dates yet";
  if (isOngoing) return "Ongoing";
  if (parseIsoDateToUtc(endDate) === null || endDate < startDate) {
    return "No end yet";
  }
  const days = diffIsoDaysInclusive(startDate, endDate);
  return days === 1 ? "1 day" : `${days} days`;
}

export function summarizeSelection(
  selection: DateSelection & { isOngoing: boolean },
): SelectionSummary {
  const { startDate, endDate, isOngoing } = selection;
  return {
    startLabel: formatIsoDateLabel(startDate) ?? "Tap a day",
    endLabel: isOngoing ? "Ongoing" : formatIsoDateLabel(endDate) ?? "Tap end day",
    durationLabel: describeDuration(startDate, endDate, isOngoing),
  };
}

/** Tone key: a picked range day always has a fill, `null` (had flow) included. */
type FlowTone = FlowLevelValue | "HAD_FLOW";

/** The Apple Health gradient the history calendar paints, kept in step with it. */
const FLOW_FILL_CLASSES: Record<FlowTone, string> = {
  NO_FLOW:
    "border border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  LIGHT: "border border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  HAD_FLOW: "border border-flow-had-border bg-flow-had-bg text-flow-had-ink",
  MEDIUM:
    "border border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  HEAVY: "border border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
};

/** Fill for a day inside the picked range; no chip tapped yet means "had flow". */
export function rangeDayFillClasses(
  flowLevel: FlowLevelValue | null | undefined,
): string {
  return FLOW_FILL_CLASSES[flowLevel ?? "HAD_FLOW"];
}

const FLOW_PILL_LABELS: Record<FlowTone, string> = {
  NO_FLOW: "No flow",
  LIGHT: "• Light",
  HAD_FLOW: "Had flow",
  MEDIUM: "•• Medium",
  HEAVY: "••• Heavy",
};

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

const PLAIN_DAY = "text-ink hover:bg-surface-muted";

const OUTSIDE_DAY = "text-ink-subtle/50 hover:bg-surface-muted";

/** Range edge marker: legible over both the palest and the deepest red. */
const RANGE_EDGE = "ring-2 ring-accent/70";

const TODAY_DAY =
  "font-semibold underline decoration-border-strong underline-offset-4";

const FlowByDateContext = createContext<
  Readonly<Record<string, FlowLevelValue | null>>
>({});

const NAV_BUTTON = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border-strong bg-surface text-ink-muted transition hover:bg-surface-muted hover:text-ink aria-disabled:opacity-40 motion-reduce:transition-none ${FOCUS_RING}`;

const CALENDAR_CLASS_NAMES: Partial<ClassNames> = {
  [UI.Root]: "w-full text-ink",
  [UI.Months]: "w-full",
  [UI.Month]: "flex flex-wrap items-center justify-between gap-1",
  [UI.MonthCaption]: "flex-1 text-center",
  [UI.CaptionLabel]:
    "text-sm font-semibold tracking-tight text-ink tabular-nums",
  [UI.PreviousMonthButton]: NAV_BUTTON,
  [UI.NextMonthButton]: NAV_BUTTON,
  [UI.Chevron]: "h-4 w-4 fill-current",
  [UI.MonthGrid]: "w-full border-collapse",
  [UI.Weekdays]: "grid grid-cols-7",
  [UI.Weekday]:
    "pb-1 text-center text-[11px] font-medium uppercase tracking-wider text-ink-subtle",
  [UI.Week]: "grid grid-cols-7",
  [UI.Day]: "p-0.5 text-center",
  [UI.DayButton]:
    "inline-flex h-11 w-full items-center justify-center rounded-xl text-sm font-medium tabular-nums transition-colors motion-reduce:transition-none",
};

// Stable component identity (wrapped in the Provider below) so DayPicker never
// remounts the button and keyboard focus survives a re-render.
function RangeDayButton({
  day,
  modifiers,
  children,
  ...buttonProps
}: DayButtonProps) {
  const flowByDate = useContext(FlowByDateContext);
  const ref = useRef<HTMLButtonElement>(null);

  // DayPicker moves focus through `tabIndex`; the focused button must own it.
  useEffect(() => {
    if (modifiers.focused) {
      ref.current?.focus();
    }
  }, [modifiers.focused]);

  const inSelection =
    Boolean(modifiers.selected) ||
    Boolean(modifiers.range_middle) ||
    Boolean(modifiers.range_start) ||
    Boolean(modifiers.range_end) ||
    Boolean(modifiers.rangeStartPending);

  // Range middle days are also `selected`; only real endpoints carry the ring.
  const isEdge =
    Boolean(modifiers.range_start) ||
    Boolean(modifiers.range_end) ||
    Boolean(modifiers.rangeStartPending) ||
    (Boolean(modifiers.selected) && !modifiers.range_middle);

  const toneClasses = inSelection
    ? rangeDayFillClasses(flowByDate[day.isoDate])
    : day.outside
      ? OUTSIDE_DAY
      : PLAIN_DAY;

  return (
    <button
      {...buttonProps}
      ref={ref}
      className={`inline-flex h-11 w-full items-center justify-center rounded-xl text-sm font-medium tabular-nums transition-colors motion-reduce:transition-none ${FOCUS_RING} ${toneClasses} ${
        isEdge ? RANGE_EDGE : ""
      } ${modifiers.today ? TODAY_DAY : ""}`}
    >
      {children}
    </button>
  );
}

const CALENDAR_COMPONENTS = { DayButton: RangeDayButton };

const LEGEND_CHIP =
  "inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted";

/** Same swatch-plus-label legend as the history calendar, so both read alike. */
function FlowLegend() {
  return (
    <ul aria-label="Flow legend" className="flex flex-wrap gap-1.5">
      {LEGEND_TONES.map((tone) => (
        <li key={tone} className={LEGEND_CHIP}>
          <span
            aria-hidden="true"
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${FLOW_SWATCH_CLASSES[tone]}`}
          />
          {FLOW_PILL_LABELS[tone]}
        </li>
      ))}
    </ul>
  );
}

interface CycleDateRangePickerProps {
  startDate: string;
  endDate: string;
  isOngoing: boolean;
  browserToday: string | null;
  startDateError: string | null;
  endDateError: string | null;
  /** Live flow chips from the form, so the picked range paints as it changes. */
  flowByDate: Readonly<Record<string, FlowLevelValue | null>>;
  onDatesChange: (selection: DateSelection) => void;
  onOngoingChange: (ongoing: boolean) => void;
}

function dateInputClasses(hasError: boolean): string {
  return [
    "mt-1 min-h-11 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink sm:text-sm",
    FOCUS_RING,
    hasError ? "border-danger" : "border-border-strong",
  ].join(" ");
}

export function CycleDateRangePicker({
  startDate,
  endDate,
  isOngoing,
  browserToday,
  startDateError,
  endDateError,
  flowByDate,
  onDatesChange,
  onOngoingChange,
}: CycleDateRangePickerProps) {
  const summary = summarizeSelection({ startDate, endDate, isOngoing });
  const startDateValue = parseIsoDateToUtc(startDate) ?? undefined;
  const endDateValue = parseIsoDateToUtc(endDate) ?? undefined;
  const today = browserToday ? parseIsoDateToUtc(browserToday) ?? undefined : undefined;

  // `null` leaves DayPicker on its own UTC "now" month so the server render and
  // the hydrating client agree; a preset or a saved start date takes over.
  const [visibleMonth, setVisibleMonth] = useState<Date | null>(() =>
    parseIsoDateToUtc(startDate),
  );

  const rangeModifiers = useMemo<Record<string, Date[]>>(() => {
    const from = parseIsoDateToUtc(startDate);
    const to = parseIsoDateToUtc(endDate);
    return { rangeStartPending: from && !to ? [from] : [] };
  }, [startDate, endDate]);

  function jumpToMonth(iso: string) {
    const month = parseIsoDateToUtc(iso);
    if (month) setVisibleMonth(month);
  }

  function applyPreset(preset: SelectionPreset | null) {
    if (!preset) return;
    onDatesChange({ startDate: preset.startDate, endDate: preset.endDate });
    onOngoingChange(preset.isOngoing);
    jumpToMonth(preset.startDate);
  }

  function handleRangeSelect(range: DateRange | undefined) {
    // An ongoing period has no end day: the range would invent one, so the
    // start is driven by `onDayClick` below and this result is ignored.
    if (isOngoing) return;
    const next = isoSelectionFromRange(range);
    if (!next) return;
    onDatesChange(next);
  }

  function handleOngoingDayClick(day: Date) {
    onDatesChange({ startDate: formatUtcDateToIso(day), endDate: "" });
  }

  function handleOngoingToggle() {
    if (isOngoing) {
      // A closed period needs an end day; seed the shortest real range so the
      // saved payload can never claim "ongoing" while the switch says closed.
      const seedEnd =
        endDate === "" && startDateValue ? formatUtcDateToIso(startDateValue) : endDate;
      onDatesChange({ startDate, endDate: seedEnd });
      onOngoingChange(false);
      return;
    }
    onDatesChange({ startDate, endDate: "" });
    onOngoingChange(true);
  }

  const startToday = browserToday ? presetStartedToday(browserToday) : null;
  const lastFiveDays = browserToday ? presetLastFiveDays(browserToday) : null;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-border bg-surface-muted px-3 py-2">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-subtle">
            Start
          </p>
          <p className="mt-0.5 text-sm font-medium text-ink tabular-nums">
            {summary.startLabel}
          </p>
        </div>
        <div className="rounded-xl border border-border bg-surface-muted px-3 py-2">
          <p className="text-[11px] font-medium uppercase tracking-wider text-ink-subtle">
            End
          </p>
          <p className="mt-0.5 text-sm font-medium text-ink tabular-nums">
            {summary.endLabel}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => applyPreset(startToday)}
          disabled={startToday === null}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          Started today
        </button>
        <button
          type="button"
          onClick={() => applyPreset(lastFiveDays)}
          disabled={lastFiveDays === null}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          Last 5 days
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={isOngoing}
          onClick={handleOngoingToggle}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border border-border-strong bg-surface px-3 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`}
        >
          <span
            aria-hidden="true"
            className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors motion-reduce:transition-none ${
              isOngoing ? "bg-accent" : "bg-border-strong"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-surface shadow-xs transition-transform motion-reduce:transition-none ${
                isOngoing ? "translate-x-[22px]" : "translate-x-[2px]"
              }`}
            />
          </span>
          Still ongoing
        </button>
      </div>

      {/* One `mode="range"` instance for both states: swapping modes remounts
          DayPicker, which reset the visible month and dropped keyboard focus. */}
      <FlowByDateContext.Provider value={flowByDate}>
        <DayPicker
          mode="range"
          required
          selected={
            startDateValue
              ? {
                  from: startDateValue,
                  to: isOngoing ? undefined : endDateValue,
                }
              : undefined
          }
          onSelect={handleRangeSelect}
          onDayClick={isOngoing ? handleOngoingDayClick : undefined}
          timeZone="UTC"
          today={today}
          month={visibleMonth ?? undefined}
          onMonthChange={(month) => setVisibleMonth(month)}
          showOutsideDays
          fixedWeeks
          navLayout="around"
          classNames={CALENDAR_CLASS_NAMES}
          components={CALENDAR_COMPONENTS}
          modifiers={rangeModifiers}
          aria-label={
            isOngoing
              ? "Pick the first day of this period"
              : "Pick the first and last day of this period"
          }
        />
      </FlowByDateContext.Provider>

      <FlowLegend />

      {startDateError && (
        <p
          id="period-start-date-error"
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {startDateError}
        </p>
      )}

      {endDateError && (
        <p
          id="period-end-date-error"
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {endDateError}
        </p>
      )}

      <details className="rounded-xl border border-border bg-surface-muted/40 px-3">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-ink-muted">
          Type dates manually
        </summary>

        <div className="grid grid-cols-1 gap-3 pb-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="period-start-date"
              className="block text-sm font-medium text-ink-muted"
            >
              Start date
            </label>
            <input
              id="period-start-date"
              name="startDate"
              type="date"
              required
              value={startDate}
              onChange={(event) => {
                const nextStart = event.target.value;
                onDatesChange({ startDate: nextStart, endDate });
                jumpToMonth(nextStart);
              }}
              aria-invalid={startDateError ? true : undefined}
              aria-describedby={
                startDateError
                  ? "period-start-date-error"
                  : "period-start-date-hint"
              }
              className={dateInputClasses(Boolean(startDateError))}
            />
            <p
              id="period-start-date-hint"
              className="mt-1 text-[13px] text-ink-subtle"
            >
              The first day of bleeding.
            </p>
          </div>

          <div>
            <label
              htmlFor="period-end-date"
              className="block text-sm font-medium text-ink-muted"
            >
              End date (optional)
            </label>
            <input
              id="period-end-date"
              name="endDate"
              type="date"
              value={isOngoing ? "" : endDate}
              disabled={isOngoing}
              min={startDate || undefined}
              onChange={(event) => {
                const nextEnd = event.target.value;
                onDatesChange({ startDate, endDate: nextEnd });
              }}
              aria-invalid={endDateError ? true : undefined}
              aria-describedby={
                endDateError ? "period-end-date-error" : "period-end-date-hint"
              }
              className={`${dateInputClasses(Boolean(endDateError))} disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-60`}
            />
            <p
              id="period-end-date-hint"
              className="mt-1 text-[13px] text-ink-subtle"
            >
              {isOngoing
                ? 'Turn off "Still ongoing" to enter an end date.'
                : "Leave blank if still ongoing."}
            </p>
          </div>
        </div>
      </details>
    </div>
  );
}
