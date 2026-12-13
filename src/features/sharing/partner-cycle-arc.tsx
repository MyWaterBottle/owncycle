"use client";

import { useSyncExternalStore } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  computePartnerTimingVisual,
  type PartnerTimingState,
  type PartnerTimingVisual,
} from "@/features/sharing/partner-view-metrics";
import type { PartnerSummaryDto } from "@/features/sharing/partner";

interface PartnerCycleArcProps {
  cycleTiming: NonNullable<PartnerSummaryDto["cycleTiming"]>;
}

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Browser-local today, so the countdown matches the viewer's own calendar day
 * rather than the server's UTC clock (docs/architecture.md).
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

const RING_TONE: Record<PartnerTimingState, string> = {
  in_period: "stroke-accent",
  upcoming: "stroke-shared/50",
  in_window: "stroke-shared",
  past_window: "stroke-shared",
  no_estimate: "stroke-border-strong",
};

function headline(visual: PartnerTimingVisual): string {
  switch (visual.state) {
    case "in_period":
      return "A period is logged as ongoing";
    case "upcoming":
      return visual.daysCount === null
        ? "Estimated next window"
        : `~${visual.daysCount} ${visual.daysCount === 1 ? "day" : "days"} to the estimated window`;
    case "in_window":
      return "The estimated window is open now";
    case "past_window":
      return `${visual.daysCount} ${visual.daysCount === 1 ? "day" : "days"} past the estimated window`;
    case "no_estimate":
      return "Not enough shared cycles for an estimate yet";
  }
}

function ringLabel(visual: PartnerTimingVisual): string {
  if (visual.state === "no_estimate") return "No cycle estimate is shared yet.";
  const range = visual.rangeLabel
    ? ` Estimated window ${visual.rangeLabel}.`
    : "";
  return `${headline(visual)}.${range}`;
}

function ArcRing({ visual }: { visual: PartnerTimingVisual }) {
  const dashOffset =
    RING_CIRCUMFERENCE * (1 - Math.min(Math.max(visual.progress, 0), 1));

  return (
    <div
      role="img"
      aria-label={ringLabel(visual)}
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
          className={`${RING_TONE[visual.state]} transition-[stroke-dashoffset] duration-500 ease-out motion-reduce:transition-none`}
        />
      </svg>
      <div
        aria-hidden="true"
        className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center"
      >
        <span className="text-2xl font-semibold tracking-tight text-ink tabular-nums">
          {visual.daysCount ?? "—"}
        </span>
        <span className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
          {visual.state === "in_period" ? "ongoing" : "days"}
        </span>
      </div>
    </div>
  );
}

export function PartnerCycleArc({ cycleTiming }: PartnerCycleArcProps) {
  const todayIso = useSyncExternalStore<string | null>(
    subscribeToNothing,
    getBrowserTodayIso,
    getServerTodayIso,
  );

  const visual = computePartnerTimingVisual(cycleTiming, todayIso);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Cycle timing
        </h2>
        {visual.rangeLabel !== null && (
          <Badge tone="estimate">Estimate · Not medical advice</Badge>
        )}
      </div>

      <div className="mt-3 flex items-center gap-4">
        <ArcRing visual={visual} />

        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold tracking-tight text-ink tabular-nums sm:text-xl">
            {headline(visual)}
          </p>
          {visual.rangeLabel !== null && (
            <p className="mt-1 text-sm font-medium text-ink tabular-nums">
              {visual.rangeLabel}
            </p>
          )}
          <p className="mt-1 text-sm text-ink-muted">
            {visual.state === "in_period"
              ? "The owner shares that a period is ongoing, not its dates."
              : "A median of the owner's logged start dates. It is not a medical or fertility prediction."}
          </p>
        </div>
      </div>
    </Card>
  );
}
