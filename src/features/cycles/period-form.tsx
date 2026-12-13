"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import {
  diffIsoDaysInclusive,
  enumerateIsoDates,
  isValidIsoDate,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";
import {
  CycleDateRangePicker,
  summarizeSelection,
  type DateSelection,
} from "@/features/cycles/cycle-date-range-picker";
import { Badge } from "@/components/ui/badge";
import {
  createPeriodSchema,
  MAX_PERIOD_DAYS,
  MAX_PRIVATE_NOTE_LENGTH,
  updatePeriodSchema,
  type FlowLevelValue,
} from "@/features/cycles/period-schemas";

/** Structural shape of a saved period; keeps this client file off server imports. */
export interface PeriodFormValues {
  id: string;
  startDate: string;
  endDate: string | null;
  days: ReadonlyArray<{ date: string; flowLevel: FlowLevelValue | null }>;
  privateNote: string | null;
}

interface PeriodFormProps {
  mode: "create" | "edit";
  period?: PeriodFormValues;
  /** Pre-fill from `?start=YYYY-MM-DD`; ignored when it is not a real date. */
  initialStartDate?: string;
}

type DateFieldName = "startDate" | "endDate" | "privateNote";
type FieldErrors = Partial<Record<DateFieldName, string>>;

const MS_PER_DAY = 86_400_000;
/** Rows rendered for an ongoing period before the user sets an end date. */
const ONGOING_STRIP_DAYS = 14;

/**
 * Browser "today" as `YYYY-MM-DD` from the local calendar date. Never
 * `toISOString()` — that is the UTC day and shifts for most timezones
 * (docs/architecture.md Date & Timezone contract).
 */
function getBrowserTodayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function addIsoDays(iso: string, days: number): string {
  const date = parseIsoDateToUtc(iso);
  if (!date) return iso;
  return new Date(date.getTime() + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * The server cannot know the visitor's local date, so it renders a neutral
 * snapshot (`null`) and the browser date is read after hydration. Same reason
 * as the QuickMark card: no hydration mismatch, no local/UTC drift.
 */
function getServerTodayIso(): string | null {
  return null;
}

function subscribeToNothing(): () => void {
  return () => {};
}

/** Calendar dates are always formatted in UTC so no timezone shifts the day. */
const DAY_LABEL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function formatDayLabel(iso: string): string {
  const date = parseIsoDateToUtc(iso);
  return date ? DAY_LABEL_FORMATTER.format(date) : iso;
}

interface FlowOption {
  value: FlowLevelValue | null;
  label: string;
  selectedClasses: string;
}

/**
 * Five Apple Health states. `null` is "Had flow" (the default for every day in
 * a period); "No flow" is the explicit override that has to be stored.
 */
const FLOW_OPTIONS: readonly FlowOption[] = [
  {
    value: null,
    label: "Had flow",
    selectedClasses:
      "border-flow-had-border bg-flow-had-bg font-semibold text-flow-had-ink",
  },
  {
    value: "NO_FLOW",
    label: "No flow",
    selectedClasses:
      "border-dashed border-flow-none-border bg-flow-none-bg font-semibold text-flow-none-ink",
  },
  {
    value: "LIGHT",
    label: "• Light",
    selectedClasses:
      "border-flow-light-border bg-flow-light-bg font-semibold text-flow-light-ink",
  },
  {
    value: "MEDIUM",
    label: "•• Medium",
    selectedClasses:
      "border-flow-medium-border bg-flow-medium-bg font-semibold text-flow-medium-ink",
  },
  {
    value: "HEAVY",
    label: "••• Heavy",
    selectedClasses:
      "border-flow-heavy-border bg-flow-heavy-bg font-semibold text-flow-heavy-ink",
  },
];

/** Two rows on purpose: five chips never fit ~287px of usable phone width. */
const FLOW_OPTION_ROWS: ReadonlyArray<{
  columns: string;
  options: readonly FlowOption[];
}> = [
  { columns: "grid-cols-2", options: FLOW_OPTIONS.slice(0, 2) },
  { columns: "grid-cols-3", options: FLOW_OPTIONS.slice(2) },
];

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/** Maps an API failure to actionable copy; never echoes health data. */
async function readApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  if (response.status === 409) {
    return "A cycle already covers one of those days. Adjust the dates so cycles never overlap.";
  }
  try {
    const body: unknown = await response.json();
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof (body as { error?: unknown }).error === "string"
    ) {
      return (body as { error: string }).error;
    }
  } catch {
    // Non-JSON error body: use the caller's copy.
  }
  return fallback;
}

export function PeriodForm({
  mode,
  period,
  initialStartDate,
}: PeriodFormProps) {
  const router = useRouter();
  // Synchronous lock: a double-tap must never fire two writes.
  const inFlightRef = useRef(false);
  // Once the redirect is queued, the busy label must survive until unmount.
  const navigatedRef = useRef(false);

  const [startDate, setStartDate] = useState(() => {
    if (period?.startDate) {
      return period.startDate;
    }
    if (mode === "create" && initialStartDate && isValidIsoDate(initialStartDate)) {
      return initialStartDate;
    }
    return "";
  });
  const [endDate, setEndDate] = useState(period?.endDate ?? "");
  // Retro-first create starts in range mode (closed cycle); edit preserves
  // whether the saved cycle is ongoing (`endDate === null`).
  const [isOngoing, setIsOngoing] = useState(
    () => mode === "edit" && period?.endDate === null,
  );
  const [flowByDate, setFlowByDate] = useState<
    Record<string, FlowLevelValue | null>
  >(() => {
    const initial: Record<string, FlowLevelValue | null> = {};
    for (const day of period?.days ?? []) {
      initial[day.date] = day.flowLevel;
    }
    return initial;
  });
  const [privateNote, setPrivateNote] = useState(period?.privateNote ?? "");
  // `null` until hydration: the server cannot know the visitor's local date.
  const browserToday = useSyncExternalStore<string | null>(
    subscribeToNothing,
    getBrowserTodayIso,
    getServerTodayIso,
  );

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [daysError, setDaysError] = useState<string | null>(null);

  const rangeError = useMemo(() => {
    if (endDate === "" || !isValidIsoDate(startDate)) return null;
    if (!isValidIsoDate(endDate)) {
      return "Enter a real calendar date (YYYY-MM-DD).";
    }
    if (endDate < startDate) {
      return "End date must be on or after the start date.";
    }
    if (diffIsoDaysInclusive(startDate, endDate) > MAX_PERIOD_DAYS) {
      return `One cycle can span at most ${MAX_PERIOD_DAYS} days.`;
    }
    return null;
  }, [startDate, endDate]);

  const stripDates = useMemo(() => {
    if (!isValidIsoDate(startDate)) return [];
    if (rangeError) return [];

    if (endDate !== "") {
      return enumerateIsoDates(startDate, endDate);
    }

    // Ongoing period: start -> today, capped at ONGOING_STRIP_DAYS rows, plus
    // every day that already has a saved flow level.
    const capIso = addIsoDays(startDate, ONGOING_STRIP_DAYS - 1);
    let lastIso = startDate;
    if (browserToday && browserToday > startDate) {
      lastIso = browserToday < capIso ? browserToday : capIso;
    }

    const dates = new Set(enumerateIsoDates(startDate, lastIso));
    for (const saved of period?.days ?? []) {
      if (
        saved.date >= startDate &&
        diffIsoDaysInclusive(startDate, saved.date) <= MAX_PERIOD_DAYS
      ) {
        dates.add(saved.date);
      }
    }
    return [...dates].sort();
  }, [startDate, endDate, rangeError, browserToday, period]);

  const endDateError = fieldErrors.endDate ?? rangeError ?? null;

  function updateStartDate(value: string) {
    setStartDate(value);
    setFieldErrors((previous) => {
      if (previous.startDate === undefined) return previous;
      const next = { ...previous };
      delete next.startDate;
      return next;
    });
  }

  function updateEndDate(value: string) {
    setEndDate(value);
    setFieldErrors((previous) => {
      if (previous.endDate === undefined) return previous;
      const next = { ...previous };
      delete next.endDate;
      return next;
    });
  }

  function handleDatesChange({
    startDate: nextStart,
    endDate: nextEnd,
  }: DateSelection) {
    updateStartDate(nextStart);
    updateEndDate(nextEnd);
  }

  function setDayFlow(date: string, value: FlowLevelValue | null) {
    setFlowByDate((previous) => ({ ...previous, [date]: value }));
    setDaysError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current) return;

    setError(null);
    setNotice(null);
    setFieldErrors({});
    setDaysError(null);

    const payload = {
      startDate,
      endDate: endDate === "" ? null : endDate,
      days: stripDates.map((date) => ({
        date,
        flowLevel: flowByDate[date] ?? null,
      })),
      privateNote,
    };

    const parsed =
      mode === "create"
        ? createPeriodSchema.safeParse(payload)
        : updatePeriodSchema.safeParse(payload);

    if (!parsed.success) {
      const nextFieldErrors: FieldErrors = {};
      let nextDaysError: string | null = null;
      let formLevelError: string | null = null;

      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "startDate") {
          nextFieldErrors.startDate ??=
            startDate.trim() === "" ? "Pick a start date" : issue.message;
        } else if (field === "endDate") {
          nextFieldErrors.endDate ??= issue.message;
        } else if (field === "privateNote") {
          nextFieldErrors.privateNote ??= issue.message;
        } else if (field === "days") {
          nextDaysError ??= issue.message;
        } else {
          formLevelError ??= issue.message;
        }
      }

      setFieldErrors(nextFieldErrors);
      setDaysError(nextDaysError);
      setError(formLevelError);
      return;
    }

    const url =
      mode === "create"
        ? "/api/periods"
        : period
          ? `/api/periods/${period.id}`
          : null;
    if (url === null) {
      setError("This cycle could not be identified. Go back to history.");
      return;
    }

    inFlightRef.current = true;
    setPending(true);
    try {
      const response = await fetch(url, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      if (!response.ok) {
        setError(
          await readApiError(response, "Could not save this cycle. Try again."),
        );
        return;
      }

      // Confirmed by the server (2xx) before any success copy is shown.
      setNotice(mode === "create" ? "Cycle saved." : "Changes saved.");
      navigatedRef.current = true;
      router.push("/history");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      if (!navigatedRef.current) {
        setPending(false);
      }
    }
  }

  const startDateError = fieldErrors.startDate ?? null;
  const privateNoteError = fieldErrors.privateNote ?? null;
  const noteOverLimit = privateNote.length > MAX_PRIVATE_NOTE_LENGTH;
  const selectionSummary = summarizeSelection({ startDate, endDate, isOngoing });

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Dates
          </h2>
          <p className="text-[13px] text-ink-muted tabular-nums">
            {selectionSummary.durationLabel}
          </p>
        </div>

        <div className="mt-3">
          <CycleDateRangePicker
            startDate={startDate}
            endDate={endDate}
            isOngoing={isOngoing}
            browserToday={browserToday}
            startDateError={startDateError}
            endDateError={endDateError}
            flowByDate={flowByDate}
            onDatesChange={handleDatesChange}
            onOngoingChange={setIsOngoing}
          />
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Flow by day
          </h2>
          <p className="text-[13px] text-ink-muted tabular-nums">
            {stripDates.length === 0
              ? "Optional"
              : `${stripDates.length} ${stripDates.length === 1 ? "day" : "days"}`}
          </p>
        </div>

        {stripDates.length === 0 ? (
          <p className="mt-2 text-[13px] text-ink-muted">
            {isValidIsoDate(startDate)
              ? "Fix the end date to see each day."
              : "Pick a start date to set flow per day."}
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {stripDates.map((date) => (
              <li
                key={date}
                className="rounded-xl border border-border bg-surface p-3"
              >
                <p
                  id={`flow-day-${date}`}
                  className="text-[13px] font-medium text-ink tabular-nums"
                >
                  {formatDayLabel(date)}
                </p>
                <div
                  role="group"
                  aria-labelledby={`flow-day-${date}`}
                  className="mt-2 space-y-1.5"
                >
                  {FLOW_OPTION_ROWS.map((row) => (
                    <div
                      key={row.columns}
                      className={`grid gap-1.5 ${row.columns}`}
                    >
                      {row.options.map((option) => {
                        const selected =
                          (flowByDate[date] ?? null) === option.value;
                        return (
                          <button
                            key={option.value ?? "HAD_FLOW"}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => setDayFlow(date, option.value)}
                            className={[
                              "inline-flex min-h-11 items-center justify-center rounded-lg border px-2 text-[13px] whitespace-nowrap transition-colors motion-reduce:transition-none",
                              FOCUS_RING,
                              selected
                                ? `ring-1 ring-inset ${option.selectedClasses}`
                                : "border-border bg-surface font-medium text-ink-subtle hover:bg-surface-muted hover:text-ink",
                            ].join(" ")}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}

        {daysError && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            {daysError}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-private-border bg-private-soft/60 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Private note
          </h2>
          <Badge tone="private">
            Encrypted at rest · Never shared with partners
          </Badge>
        </div>

        <label
          htmlFor="private-note"
          className="mt-3 block text-sm font-medium text-ink-muted"
        >
          Note (optional)
        </label>
        <textarea
          id="private-note"
          name="privateNote"
          rows={4}
          maxLength={MAX_PRIVATE_NOTE_LENGTH}
          value={privateNote}
          onChange={(event) => {
            setPrivateNote(event.target.value);
            setFieldErrors((previous) => {
              if (previous.privateNote === undefined) return previous;
              const next = { ...previous };
              delete next.privateNote;
              return next;
            });
          }}
          aria-invalid={privateNoteError ? true : undefined}
          aria-describedby={
            privateNoteError ? "private-note-error" : "private-note-hint"
          }
          className={[
            "mt-1 min-h-24 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base text-ink placeholder:text-ink-subtle sm:text-sm",
            FOCUS_RING,
            privateNoteError ? "border-danger" : "border-private-border",
          ].join(" ")}
          placeholder="Anything you want to remember about this cycle."
        />

        <div className="mt-1 flex flex-wrap items-start justify-between gap-2">
          <p id="private-note-hint" className="text-[13px] text-ink-muted">
            Saved with this cycle — edit or remove it any time.
          </p>
          <p
            className={`ml-auto text-[13px] tabular-nums ${noteOverLimit ? "text-danger" : "text-ink-subtle"}`}
          >
            {privateNote.length}/{MAX_PRIVATE_NOTE_LENGTH}
          </p>
        </div>

        {privateNoteError && (
          <p id="private-note-error" className="mt-1 text-sm text-danger">
            {privateNoteError}
          </p>
        )}
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-xl border border-shared-border bg-shared-soft px-3.5 py-2.5 text-sm text-shared"
        >
          {notice}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={pending}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          {pending
            ? "Saving..."
            : mode === "create"
              ? "Save cycle"
              : "Save changes"}
        </button>
        <Link
          href={mode === "create" ? "/dashboard" : "/history"}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none ${FOCUS_RING}`}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
