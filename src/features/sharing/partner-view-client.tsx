"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { formatUtcMonthDay } from "@/features/cycles/dates";
import { PartnerCycleArc } from "@/features/sharing/partner-cycle-arc";
import { PartnerSharedCalendar } from "@/features/sharing/partner-shared-calendar";
import type {
  PartnerDetailDayDto,
  PartnerDetailDto,
  PartnerSummaryDto,
} from "@/features/sharing/partner";

interface PartnerViewClientProps {
  summary: PartnerSummaryDto;
  /** Today in the viewer's saved timezone, resolved on the server. */
  serverTodayIso: string;
}

const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const DESTRUCTIVE_BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2 text-sm font-medium text-danger transition hover:bg-danger hover:text-white disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type FlowKey = "NO_FLOW" | "LIGHT" | "MEDIUM" | "HEAVY" | "HAD_FLOW";

const FLOW_CHIP_CLASSES: Record<FlowKey, string> = {
  NO_FLOW:
    "border border-dashed border-flow-none-border bg-flow-none-bg text-flow-none-ink",
  LIGHT: "border border-flow-light-border bg-flow-light-bg text-flow-light-ink",
  MEDIUM:
    "border border-flow-medium-border bg-flow-medium-bg text-flow-medium-ink",
  HEAVY:
    "border border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
  HAD_FLOW:
    "border border-flow-had-border bg-flow-had-bg text-flow-had-ink",
};

/** Text + dots, so flow level never relies on color alone. */
const FLOW_CHIP_LABELS: Record<FlowKey, string> = {
  NO_FLOW: "No flow",
  LIGHT: "• Light",
  MEDIUM: "•• Medium",
  HEAVY: "••• Heavy",
  HAD_FLOW: "Had flow",
};

const FLOW_WORDS: Record<FlowKey, string> = {
  NO_FLOW: "no flow",
  LIGHT: "light flow",
  MEDIUM: "medium flow",
  HEAVY: "heavy flow",
  HAD_FLOW: "had flow",
};

/** Dot size and colour both grow with the level: never colour-only. */
const STRIP_DOT_CLASSES: Record<FlowKey, string> = {
  NO_FLOW:
    "h-2 w-2 border border-dashed border-flow-none-border bg-flow-none-bg",
  HAD_FLOW: "h-2.5 w-2.5 border border-flow-had-border bg-flow-had-bg",
  LIGHT: "h-3 w-3 border border-flow-light-border bg-flow-light-bg",
  MEDIUM: "h-3.5 w-3.5 border border-flow-medium-border bg-flow-medium-bg",
  HEAVY: "h-4 w-4 border border-flow-heavy-border bg-flow-heavy-bg",
};

const STRIP_FILL_CLASSES: Record<FlowKey, string> = {
  NO_FLOW: "fill-flow-none-bg",
  HAD_FLOW: "fill-flow-had-bg",
  LIGHT: "fill-flow-light-bg",
  MEDIUM: "fill-flow-medium-bg",
  HEAVY: "fill-flow-heavy-bg",
};

const STRIP_LEGEND_TONES: readonly FlowKey[] = [
  "NO_FLOW",
  "HAD_FLOW",
  "LIGHT",
  "MEDIUM",
  "HEAVY",
];

function flowKey(level: PartnerDetailDayDto["flowLevel"]): FlowKey {
  return level ?? "HAD_FLOW";
}

function FlowChip({ level }: { level: PartnerDetailDayDto["flowLevel"] }) {
  const key = flowKey(level);
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${FLOW_CHIP_CLASSES[key]}`}
    >
      {FLOW_CHIP_LABELS[key]}
    </span>
  );
}

type HeavyFlowStatus = NonNullable<
  PartnerSummaryDto["heavyFlowHeadsUp"]
>["status"];

const HEAVY_STATUS: Record<
  HeavyFlowStatus,
  { label: string; dots: number; className: string }
> = {
  flagged: {
    label: "Heavy day flagged",
    dots: 3,
    className: "border-flow-heavy-border bg-flow-heavy-bg text-flow-heavy-ink",
  },
  none_flagged: {
    label: "No heavy day flagged",
    dots: 1,
    className: "border-border bg-surface-muted text-ink-muted",
  },
  no_active_period: {
    label: "No active period",
    dots: 0,
    className: "border-border bg-surface text-ink-muted",
  },
};

/** Dots plus words: the status is never conveyed by colour alone. */
function StatusPill({ status }: { status: HeavyFlowStatus }) {
  const tone = HEAVY_STATUS[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone.className}`}
    >
      <span aria-hidden="true" className="flex items-center gap-0.5">
        {Array.from({ length: tone.dots }).map((_, index) => (
          <span key={index} className="h-1 w-1 rounded-full bg-current" />
        ))}
      </span>
      {tone.label}
    </span>
  );
}

function formatPeriodRange(startDate: string, endDate: string | null): string {
  const start = formatUtcMonthDay(startDate);
  return endDate ? `${start} – ${formatUtcMonthDay(endDate)}` : `${start} – ongoing`;
}

async function readApiError(
  response: Response,
  fallback: string,
): Promise<string> {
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

/**
 * Flow-only strips: no date, no day number, no offset — just the marks the
 * owner enabled, so relative timing can never be inferred (ADR 0016).
 */
function FlowPatternStrip({ days }: { days: readonly PartnerDetailDayDto[] }) {
  const counts = new Map<FlowKey, number>();
  for (const day of days) {
    const key = flowKey(day.flowLevel);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const total = days.length;
  const spoken = days.map((day) => FLOW_WORDS[flowKey(day.flowLevel)]).join(", ");

  let offset = 0;
  const segments: Array<{ key: FlowKey; x: number; width: number }> = [];
  for (const key of STRIP_LEGEND_TONES) {
    const count = counts.get(key) ?? 0;
    if (count === 0) continue;
    const width = (count / total) * 100;
    segments.push({ key, x: offset, width });
    offset += width;
  }

  return (
    <>
      <div
        role="img"
        aria-label={`Daily flow marks, in order: ${spoken}.`}
        className="mt-2 flex flex-wrap items-center gap-1.5"
      >
        {days.map((day, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={`inline-block shrink-0 rounded-full ${STRIP_DOT_CLASSES[flowKey(day.flowLevel)]}`}
          />
        ))}
      </div>

      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        role="img"
        aria-label={STRIP_LEGEND_TONES.filter((key) => counts.get(key))
          .map((key) => `${counts.get(key)} ${FLOW_WORDS[key]}`)
          .join(", ")}
        className="mt-2 h-2 w-full"
      >
        {segments.map((segment) => (
          <rect
            key={segment.key}
            x={segment.x}
            y="0"
            width={segment.width}
            height="6"
            className={STRIP_FILL_CLASSES[segment.key]}
          />
        ))}
      </svg>

      <ul className="mt-2 flex flex-wrap gap-1.5">
        {STRIP_LEGEND_TONES.filter((key) => (counts.get(key) ?? 0) > 0).map(
          (key) => (
            <li
              key={key}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums"
            >
              <span
                aria-hidden="true"
                className={`inline-block rounded-full ${STRIP_DOT_CLASSES[key]}`}
              />
              {FLOW_CHIP_LABELS[key]} · {counts.get(key)}
            </li>
          ),
        )}
      </ul>
    </>
  );
}

export function PartnerViewClient({
  summary,
  serverTodayIso,
}: PartnerViewClientProps) {
  const router = useRouter();
  // Synchronous guards: a double-tap must never fire two overlapping writes.
  const detailInFlightRef = useRef(false);
  const leaveInFlightRef = useRef(false);
  // Once the redirect is queued, the busy label must survive until unmount.
  const navigatedRef = useRef(false);

  const [detail, setDetail] = useState<PartnerDetailDto | null>(null);
  const [detailUnavailable, setDetailUnavailable] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailView, setDetailView] = useState<"calendar" | "list">("calendar");

  const [leaveConfirm, setLeaveConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const estimate = summary.cycleTiming?.estimate
    ? {
        windowStartDate: summary.cycleTiming.estimate.windowStartDate,
        windowEndDate: summary.cycleTiming.estimate.windowEndDate,
      }
    : null;

  async function loadDetail() {
    if (detailInFlightRef.current) return;
    detailInFlightRef.current = true;
    setLoadingDetail(true);
    setDetailError(null);

    try {
      const response = await fetch(
        `/api/partner/${summary.relationshipId}/detail`,
      );

      if (response.status === 403) {
        setDetailUnavailable(true);
        return;
      }

      if (!response.ok) {
        setDetailError(
          await readApiError(response, "Could not load the detailed view."),
        );
        return;
      }

      const body = (await response.json()) as { detail: PartnerDetailDto };
      setDetail(body.detail);
    } catch {
      setDetailError("Network error. Please try again.");
    } finally {
      detailInFlightRef.current = false;
      setLoadingDetail(false);
    }
  }

  async function handleLeave() {
    if (leaveInFlightRef.current) return;
    leaveInFlightRef.current = true;
    setLeaving(true);
    setLeaveError(null);

    try {
      const response = await fetch(
        `/api/partner/${summary.relationshipId}/leave`,
        { method: "POST" },
      );

      if (!response.ok) {
        setLeaveError(
          await readApiError(response, "Could not stop viewing this account."),
        );
        return;
      }

      // Navigate only after the server confirmed the revoke.
      navigatedRef.current = true;
      router.push("/sharing");
      router.refresh();
    } catch {
      setLeaveError("Network error. Please try again.");
    } finally {
      leaveInFlightRef.current = false;
      if (!navigatedRef.current) {
        setLeaving(false);
      }
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-shared-border bg-shared-soft p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Viewing what {summary.ownerDisplayName} chose to share
        </h2>
        <p className="mt-2 text-sm text-shared">
          Only the signals switched on for you reach this page. Everything else
          stays private.
        </p>
      </section>

      {summary.nothingShared && (
        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Nothing is currently shared
          </h2>
          <p className="mt-2 text-sm text-ink-muted">
            {summary.ownerDisplayName} has linked you, but every sharing toggle
            is off. This page stays empty until they turn something on.
          </p>
        </section>
      )}

      {summary.cycleTiming && (
        <PartnerCycleArc cycleTiming={summary.cycleTiming} />
      )}

      {summary.heavyFlowHeadsUp && (
        <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-ink">
              Heavy-flow heads-up
            </h2>
            <StatusPill status={summary.heavyFlowHeadsUp.status} />
          </div>
          <p className="mt-2 text-[13px] text-ink-muted">
            This states only what was marked in the app. It is not medical
            advice.
          </p>
        </section>
      )}

      {summary.detailAvailable && (
        <Disclosure
          label="Detailed view"
          className="rounded-2xl border border-border bg-surface p-4 sm:p-5"
        >
          <p className="text-[13px] text-ink-muted">
            {detailUnavailable
              ? "Detailed sharing was turned off for you."
              : "The 12 most recent cycles. Only the fields switched on for you are sent."}
          </p>

          {detailUnavailable ? (
            <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-[13px] text-ink-muted">
              Nothing more is available here. Ask {summary.ownerDisplayName} if
              you think this is a mistake.
            </p>
          ) : detail === null ? (
            <>
              <button
                type="button"
                onClick={loadDetail}
                disabled={loadingDetail}
                className={`${PRIMARY_BUTTON} mt-3`}
              >
                {loadingDetail ? "Loading..." : "Load detailed view"}
              </button>
              <p className="mt-2 text-[13px] text-ink-subtle">
                Opening this view is recorded in {summary.ownerDisplayName}
                &apos;s access log.
              </p>
            </>
          ) : (
            <>
              <p className="mt-2 text-[13px] text-ink-subtle">
                {detail.fields.dates && detail.fields.flow
                  ? "Cycle dates and the flow level marked each day."
                  : detail.fields.dates
                    ? "Cycle start and end dates. Day-level flow is not shared."
                    : "The flow level marked each day. Cycle dates are not shared."}
              </p>

              {detail.periods.length === 0 ? (
                <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-[13px] text-ink-muted">
                  No cycles logged in this range.
                </p>
              ) : detail.fields.dates ? (
                <>
                  <div
                    role="group"
                    aria-label="Detailed view style"
                    className="mt-3 grid grid-cols-2 gap-1.5"
                  >
                    {(["calendar", "list"] as const).map((view) => (
                      <button
                        key={view}
                        type="button"
                        aria-pressed={detailView === view}
                        onClick={() => setDetailView(view)}
                        className={[
                          "inline-flex min-h-11 items-center justify-center rounded-xl border px-3 text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                          detailView === view
                            ? "border-shared-border bg-shared-soft font-semibold text-shared"
                            : "border-border-strong bg-surface text-ink hover:bg-surface-muted",
                        ].join(" ")}
                      >
                        {view === "calendar" ? "Calendar" : "List"}
                      </button>
                    ))}
                  </div>

                  {detailView === "calendar" ? (
                    <div className="mt-3">
                      <PartnerSharedCalendar
                        periods={detail.periods}
                        estimate={estimate}
                        includeFlow={detail.fields.flow}
                        serverTodayIso={serverTodayIso}
                      />
                    </div>
                  ) : (
                    <ol className="mt-3 divide-y divide-border">
                      {detail.periods.map((period, periodIndex) => (
                        <li key={periodIndex} className="py-3">
                          <p className="text-sm font-medium text-ink">
                            {period.startDate
                              ? formatPeriodRange(
                                  period.startDate,
                                  period.endDate ?? null,
                                )
                              : `Recent cycle ${periodIndex + 1}`}
                          </p>

                          {period.days !== undefined &&
                            (period.days.length === 0 ? (
                              <p className="mt-1 text-[13px] text-ink-muted">
                                No individual day marks were logged.
                              </p>
                            ) : (
                              <ul className="mt-2 space-y-1.5">
                                {period.days.map((day, dayIndex) => (
                                  <li
                                    key={`${periodIndex}-${dayIndex}`}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    {day.date && (
                                      <span className="text-[13px] tabular-nums text-ink-muted">
                                        {formatUtcMonthDay(day.date)}
                                      </span>
                                    )}
                                    <FlowChip level={day.flowLevel} />
                                  </li>
                                ))}
                              </ul>
                            ))}
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              ) : detail.fields.flow ? (
                <>
                  <ul className="mt-3 divide-y divide-border">
                    {detail.periods.map((period, periodIndex) => (
                      <li key={periodIndex} className="py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium text-ink">
                            Recent cycle {periodIndex + 1}
                          </p>
                          <span className="text-[13px] text-ink-subtle tabular-nums">
                            {period.days?.length ?? 0} marked day
                            {(period.days?.length ?? 0) === 1 ? "" : "s"}
                          </span>
                        </div>

                        {period.days === undefined ||
                        period.days.length === 0 ? (
                          <p className="mt-1 text-[13px] text-ink-muted">
                            No individual day marks were logged.
                          </p>
                        ) : (
                          <FlowPatternStrip days={period.days} />
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[13px] text-ink-subtle">
                    Cycle dates are not shared. Marks are shown in order only —
                    no dates and no day numbers.
                  </p>
                </>
              ) : (
                <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-[13px] text-ink-muted">
                  No detailed fields are shared right now.
                </p>
              )}
            </>
          )}

          {!detailUnavailable && detail === null && detailError && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
            >
              {detailError}
            </p>
          )}
        </Disclosure>
      )}

      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Stop viewing
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Leaving closes your access to {summary.ownerDisplayName}&apos;s
          cycles. They keep their own record and see the revoke in their access
          log. You can only rejoin if they send you a new invite link.
        </p>

        {leaveConfirm ? (
          <div className="mt-3 rounded-xl border border-danger-border bg-danger-soft p-3">
            <p className="text-sm text-danger">
              Stop viewing {summary.ownerDisplayName}?
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setLeaveConfirm(false)}
                disabled={leaving}
                className={buttonClasses("secondary")}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleLeave}
                disabled={leaving}
                className={DESTRUCTIVE_BUTTON}
              >
                {leaving ? "Leaving..." : "Confirm leave"}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLeaveConfirm(true)}
            disabled={leaving}
            className={`${DESTRUCTIVE_BUTTON} mt-3`}
          >
            Stop viewing
          </button>
        )}

        {leaveError && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            {leaveError}
          </p>
        )}
      </section>
    </div>
  );
}
