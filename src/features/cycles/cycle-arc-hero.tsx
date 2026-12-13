"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUtcMonthDay } from "@/features/cycles/dates";
import {
  computeHomeCycleStatus,
  type HomeCycleStatus,
} from "@/features/cycles/home-metrics";
import type { CycleEstimateResult } from "@/features/cycles/median";
import type { FlowLevelValue } from "@/features/cycles/period-schemas";
import type { PeriodSummaryDto } from "@/features/cycles/periods";

interface CycleArcHeroProps {
  periods: readonly PeriodSummaryDto[];
  estimateResult: CycleEstimateResult;
}

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Browser "today" from the local calendar date. Deliberately NOT
 * `toISOString()`: that is the UTC day, which is the previous or next date for
 * most of the world (docs/architecture.md Date & Timezone contract).
 */
function getBrowserTodayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function getServerTodayIso(): string | null {
  return null;
}

function subscribeToNothing(): () => void {
  return () => {};
}

/** Maps an API failure to actionable copy; never echoes health data. */
async function readApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  if (response.status === 409) {
    return "That day is already inside a logged cycle. Edit that cycle instead.";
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
    // Non-JSON error body: fall back to the caller's copy.
  }
  return fallback;
}

interface FlowChip {
  value: FlowLevelValue | null;
  label: string;
  spoken: string;
  dots: number;
  activeClasses: string;
}

/** Five Apple Health states; `null` is the default "Had flow" of any period day. */
const FLOW_CHIPS: readonly FlowChip[] = [
  {
    value: "NO_FLOW",
    label: "No flow",
    spoken: "no flow",
    dots: 0,
    activeClasses:
      "border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  },
  {
    value: null,
    label: "Had flow",
    spoken: "had flow",
    dots: 0,
    activeClasses:
      "border-flow-had-border bg-flow-had-bg text-flow-had-ink",
  },
  {
    value: "LIGHT",
    label: "Light",
    spoken: "light flow",
    dots: 1,
    activeClasses:
      "border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  },
  {
    value: "MEDIUM",
    label: "Medium",
    spoken: "medium flow",
    dots: 2,
    activeClasses:
      "border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  },
  {
    value: "HEAVY",
    label: "Heavy",
    spoken: "heavy flow",
    dots: 3,
    activeClasses:
      "border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
  },
];

function CycleArc({
  progress,
  tone,
  label,
  day,
  caption,
  animate,
}: {
  progress: number;
  tone: string;
  label: string;
  day: string;
  caption: string;
  animate: boolean;
}) {
  const dashOffset = RING_CIRCUMFERENCE * (1 - Math.min(Math.max(progress, 0), 1));

  return (
    <div
      role="img"
      aria-label={label}
      className="relative h-32 w-32 shrink-0 sm:h-36 sm:w-36"
    >
      <svg
        viewBox="0 0 120 120"
        aria-hidden="true"
        focusable="false"
        className="h-full w-full -rotate-90"
      >
        <circle
          cx="60"
          cy="60"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="10"
          className="stroke-border"
        />
        <circle
          cx="60"
          cy="60"
          r={RING_RADIUS}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={dashOffset}
          className={`${tone} ${
            // The first real value is a paint, not a change worth animating.
            animate
              ? "transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none"
              : ""
          }`}
        />
      </svg>
      <div
        aria-hidden="true"
        className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center"
      >
        <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
          {day}
        </span>
        <span className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
          {caption}
        </span>
      </div>
    </div>
  );
}

interface ArcSummary {
  overline: string;
  headline: string;
  detail: string;
  day: string;
  caption: string;
  progress: number;
  tone: string;
  ringLabel: string;
  windowLine: string | null;
}

function describeStatus(
  status: Exclude<HomeCycleStatus, { kind: "empty" }>,
): ArcSummary {
  if (status.kind === "ongoing") {
    const day = status.dayOfPeriod;
    return {
      overline: "Current period",
      headline: day === null ? "Period in progress" : `Day ${day} of your period`,
      detail:
        status.typicalPeriodLength === null
          ? `Started ${formatUtcMonthDay(status.startDate)}.`
          : `Started ${formatUtcMonthDay(status.startDate)} · your typical period is ${status.typicalPeriodLength} days.`,
      day: day === null ? "—" : String(day),
      caption: "day",
      progress: status.arcProgress,
      tone: "stroke-accent",
      ringLabel:
        day === null
          ? "Current period in progress."
          : `Day ${day} of your current period.`,
      windowLine: null,
    };
  }

  if (status.kind === "needs_more_data") {
    const day = status.cycleDay;
    return {
      overline: "Between cycles",
      headline: day === null ? "Cycle tracking" : `Day ${day} of your cycle`,
      detail: "Log one more cycle and a median estimate appears here.",
      day: day === null ? "—" : String(day),
      caption: "day",
      progress: 0,
      tone: "stroke-accent/70",
      ringLabel:
        day === null
          ? "No cycle estimate yet."
          : `Day ${day} of your cycle. No estimate yet.`,
      windowLine: null,
    };
  }

  const day = status.cycleDay;
  const detail =
    status.windowState === "upcoming" && status.daysUntilWindowStart !== null
      ? `~${status.daysUntilWindowStart} ${status.daysUntilWindowStart === 1 ? "day" : "days"} to the estimated window`
      : status.windowState === "in_window"
        ? "The estimated window is open now"
        : status.windowState === "past_window" &&
            status.daysPastWindowEnd !== null
          ? `${status.daysPastWindowEnd} ${status.daysPastWindowEnd === 1 ? "day" : "days"} past the estimated window`
          : "Next window estimated from your logged cycles";

  return {
    overline: "Current cycle",
    headline: day === null ? "Between cycles" : `Day ${day} of your cycle`,
    detail,
    day: day === null ? "—" : String(day),
    caption: "day",
    progress: status.arcProgress,
    tone: "stroke-accent/70",
    ringLabel:
      day === null
        ? "Between cycles."
        : `Day ${day} of your cycle. ${detail}.`,
    windowLine: `${formatUtcMonthDay(status.estimate.windowStartDate)} – ${formatUtcMonthDay(status.estimate.windowEndDate)}`,
  };
}

export function CycleArcHero({ periods, estimateResult }: CycleArcHeroProps) {
  const router = useRouter();
  // Synchronous guard: a double-tap must never fire two overlapping writes.
  const inFlightRef = useRef(false);

  const [pendingAction, setPendingAction] = useState<"start" | "end" | null>(
    null,
  );
  const [flowPending, setFlowPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // `null` until hydration: the server cannot know the visitor's local date, so
  // the first paint stays neutral and hydration never mismatches.
  const todayIso = useSyncExternalStore<string | null>(
    subscribeToNothing,
    getBrowserTodayIso,
    getServerTodayIso,
  );

  // Animating the first resolved day count reads as a flash, so the ring's
  // transition is switched on a frame after mount, once that value is painted.
  const [animateRing, setAnimateRing] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnimateRing(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const status = useMemo(
    () => computeHomeCycleStatus(periods, estimateResult, todayIso),
    [periods, estimateResult, todayIso],
  );

  async function handleStartToday() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPendingAction("start");
    setError(null);
    setNotice(null);

    try {
      const response = await fetch("/api/periods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startDate: getBrowserTodayIso(), endDate: null }),
      });

      if (!response.ok) {
        setError(await readApiError(response, "Could not mark today. Try again."));
        return;
      }

      setNotice("Marked your period as started today.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPendingAction(null);
    }
  }

  async function handleEndToday(periodId: string) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPendingAction("end");
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/periods/${periodId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endDate: getBrowserTodayIso() }),
      });

      if (!response.ok) {
        setError(await readApiError(response, "Could not mark today. Try again."));
        return;
      }

      setNotice("Marked your period as ended today.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPendingAction(null);
    }
  }

  async function handleFlow(periodId: string, flowLevel: FlowLevelValue | null) {
    if (inFlightRef.current || todayIso === null) return;
    inFlightRef.current = true;
    setFlowPending(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/periods/${periodId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dayFlow: { date: todayIso, flowLevel } }),
      });

      if (!response.ok) {
        setError(
          await readApiError(response, "Could not save today's flow. Try again."),
        );
        return;
      }

      // No optimistic state: the pressed chip only moves once the refreshed
      // server payload carries the stored level.
      setNotice("Today's flow saved.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setFlowPending(false);
    }
  }

  const feedback = (
    <>
      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mt-3 rounded-xl border border-shared-border bg-shared-soft px-3.5 py-2.5 text-sm text-shared"
        >
          {notice}
        </p>
      )}
    </>
  );

  if (status.kind === "empty") {
    return (
      <Card>
        <p className="text-xs font-medium tracking-wider text-ink-muted uppercase">
          Welcome
        </p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight text-ink">
          A calm record of your cycle
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          About 15 seconds to start: mark the day your period starts, or log a
          cycle that already ended. Nothing is shared unless you turn on partner
          sharing.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            onClick={handleStartToday}
            disabled={pendingAction !== null}
            className="flex-1 sm:flex-none"
          >
            {pendingAction === "start" ? "Saving..." : "Started today"}
          </Button>
          <Link
            href="/periods/new"
            className={`${buttonClasses("secondary")} flex-1 sm:flex-none`}
          >
            Log your first cycle
          </Link>
        </div>

        <Link
          href="/sharing"
          className="mt-2 inline-flex min-h-11 items-center text-[13px] font-medium text-ink-muted underline decoration-border-strong underline-offset-4 transition hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Have a partner invite? Open Sharing
        </Link>

        {feedback}
      </Card>
    );
  }

  const summary = describeStatus(status);
  const showEstimateBadge =
    status.kind === "between" && summary.windowLine !== null;
  // Ending "today" cannot succeed before the period's own start date, so that
  // state renders no action rather than a button whose request must fail.
  const canEndToday =
    status.kind === "ongoing" && (todayIso === null || status.dayOfPeriod !== null);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium tracking-wider text-ink-muted uppercase">
          {summary.overline}
        </p>
        {showEstimateBadge && (
          <Badge tone="estimate">Estimate · Not medical advice</Badge>
        )}
      </div>

      <div className="mt-3 flex items-center gap-4">
        <CycleArc
          progress={summary.progress}
          tone={summary.tone}
          label={summary.ringLabel}
          day={summary.day}
          caption={summary.caption}
          animate={animateRing}
        />

        <div className="min-w-0 flex-1">
          <p className="min-h-7 text-xl font-semibold tracking-tight text-ink tabular-nums sm:min-h-8 sm:text-2xl">
            {summary.headline}
          </p>
          <p className="mt-1 text-sm text-ink-muted tabular-nums">
            {summary.detail}
          </p>
          {summary.windowLine && (
            <p className="mt-1 text-sm font-medium text-ink tabular-nums">
              {summary.windowLine}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {status.kind === "ongoing" ? (
          <>
            {canEndToday && (
              <Button
                onClick={() => handleEndToday(status.periodId)}
                disabled={pendingAction !== null || flowPending}
              >
                {pendingAction === "end" ? "Saving..." : "Ended today"}
              </Button>
            )}
            <Link
              href={`/periods/${status.periodId}/edit`}
              className={buttonClasses("secondary")}
            >
              Edit details
            </Link>
          </>
        ) : (
          <Button
            onClick={handleStartToday}
            disabled={pendingAction !== null || flowPending}
          >
            {pendingAction === "start" ? "Saving..." : "Started today"}
          </Button>
        )}
      </div>

      {status.kind === "ongoing" && status.canLogTodayFlow && (
        <div className="mt-4 border-t border-border pt-3">
          <p
            id="home-today-flow-label"
            className="text-xs font-medium tracking-wider text-ink-muted uppercase"
          >
            Today&apos;s flow
          </p>
          <div
            role="group"
            aria-labelledby="home-today-flow-label"
            className="mt-2 grid grid-cols-5 gap-1.5"
          >
            {FLOW_CHIPS.map((chip) => {
              const selected = status.todayFlowLevel === chip.value;
              return (
                <button
                  key={chip.value ?? "HAD_FLOW"}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`Today's flow: ${chip.spoken}`}
                  disabled={flowPending || pendingAction !== null}
                  onClick={() => handleFlow(status.periodId, chip.value)}
                  className={[
                    "inline-flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-full border px-1 py-1.5 text-[11px] leading-tight font-medium tabular-nums transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50",
                    selected
                      ? `ring-1 ring-inset ${chip.activeClasses}`
                      : "border-border bg-surface text-ink-subtle hover:bg-surface-muted hover:text-ink",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-1.5 items-center gap-0.5"
                  >
                    {Array.from({ length: chip.dots }).map((_, index) => (
                      <span
                        key={index}
                        className="h-1 w-1 rounded-full bg-current"
                      />
                    ))}
                  </span>
                  <span>{chip.label}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[13px] text-ink-subtle">
            {flowPending ? "Saving..." : "One tap. Only your account can see it."}
          </p>
        </div>
      )}

      {feedback}
    </Card>
  );
}
