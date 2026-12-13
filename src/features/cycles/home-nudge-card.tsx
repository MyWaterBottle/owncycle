"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUtcMonthDay } from "@/features/cycles/dates";
import {
  computeHomeCycleStatus,
  computeHomeNudge,
  type HomeCycleStatus,
} from "@/features/cycles/home-metrics";
import type { CycleEstimateResult } from "@/features/cycles/median";
import type { PeriodSummaryDto } from "@/features/cycles/periods";
import { GapOverrideButton } from "./gap-override-button";

const HIDE_NUDGES_KEY = "owncycle:hideHomeNudges";

interface HomeNudgeCardProps {
  periods: readonly PeriodSummaryDto[];
  estimateResult: CycleEstimateResult;
}

function subscribeToNudgePreference(onStoreChange: () => void): () => void {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function getNudgePreferenceSnapshot(): boolean {
  try {
    return window.localStorage.getItem(HIDE_NUDGES_KEY) === "1";
  } catch {
    // Storage can throw (private mode, blocked cookies): defaults to visible.
    return false;
  }
}

function getServerNudgePreferenceSnapshot(): boolean {
  return false;
}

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

export function HomeNudgeCard({ periods, estimateResult }: HomeNudgeCardProps) {
  const todayIso = useSyncExternalStore<string | null>(
    subscribeToNothing,
    getBrowserTodayIso,
    getServerTodayIso,
  );

  const storedHidden = useSyncExternalStore<boolean>(
    subscribeToNudgePreference,
    getNudgePreferenceSnapshot,
    getServerNudgePreferenceSnapshot,
  );
  // Local override keeps the toggle working when storage is unavailable.
  const [sessionHidden, setSessionHidden] = useState<boolean | null>(null);
  const hidden = sessionHidden ?? storedHidden;

  const status: HomeCycleStatus = computeHomeCycleStatus(
    periods,
    estimateResult,
    todayIso,
  );
  const nudge = computeHomeNudge(status, estimateResult);

  function setHidden(next: boolean) {
    setSessionHidden(next);
    try {
      window.localStorage.setItem(HIDE_NUDGES_KEY, next ? "1" : "0");
    } catch {
      // Storage refused the write; the in-memory preference still applies.
    }
  }

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        className="inline-flex min-h-11 items-center text-[13px] font-medium text-ink-muted underline decoration-border-strong underline-offset-4 transition hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Status nudges off · Turn on
      </button>
    );
  }

  if (nudge === null) {
    return null;
  }

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-2">
      <p className="text-xs font-medium tracking-wider text-ink-muted uppercase">
        Gentle reminder
      </p>
      <Button
        variant="ghost"
        onClick={() => setHidden(true)}
        className="text-[13px]"
      >
        Hide nudges
      </Button>
    </div>
  );

  if (nudge.kind === "skipped_gap") {
    return (
      <Card>
        {header}
        <h2 className="mt-1 text-base font-semibold tracking-tight text-ink">
          Did you skip a cycle?
        </h2>
        <p className="mt-1 text-sm text-ink-muted tabular-nums">
          Skipped a{" "}
          <span className="font-medium text-ink">{nudge.gap.days}-day</span> gap (
          {formatUtcMonthDay(nudge.gap.fromStartDate)} –{" "}
          {formatUtcMonthDay(nudge.gap.toStartDate)}) from your estimate. Log it
          if you forgot.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/periods/new" className={buttonClasses("secondary")}>
            Log missing cycle
          </Link>
          <GapOverrideButton
            periodId={nudge.gap.periodId}
            nextIncludeLongGap={true}
            label="No, keep in estimate"
          />
        </div>
      </Card>
    );
  }

  const range = `${formatUtcMonthDay(nudge.windowStartDate)} – ${formatUtcMonthDay(nudge.windowEndDate)}`;

  if (nudge.kind === "upcoming_window") {
    return (
      <Card>
        {header}
        <h2 className="mt-1 text-base font-semibold tracking-tight text-ink tabular-nums">
          Window opens in {nudge.daysUntilWindowStart}{" "}
          {nudge.daysUntilWindowStart === 1 ? "day" : "days"}
        </h2>
        <p className="mt-1 text-sm text-ink-muted tabular-nums">{range}</p>
        <p className="mt-1 text-[13px] text-ink-muted">
          Median of your own cycles. Nothing to log until it starts.
        </p>
      </Card>
    );
  }

  if (nudge.kind === "in_window") {
    return (
      <Card>
        {header}
        <h2 className="mt-1 text-base font-semibold tracking-tight text-ink">
          Estimated window is open
        </h2>
        <p className="mt-1 text-sm text-ink-muted tabular-nums">{range}</p>
        <p className="mt-1 text-[13px] text-ink-muted">
          Log it whenever it starts. Nothing here has to be acted on.
        </p>
      </Card>
    );
  }

  return (
    <Card>
      {header}
      <h2 className="mt-1 text-base font-semibold tracking-tight text-ink tabular-nums">
        {nudge.daysPastWindowEnd}{" "}
        {nudge.daysPastWindowEnd === 1 ? "day" : "days"} past the estimated
        window
      </h2>
      <p className="mt-1 text-sm text-ink-muted tabular-nums">
        {range} · log it if your period started, or hide nudges until later.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href="/periods/new" className={buttonClasses("secondary")}>
          Log a cycle
        </Link>
      </div>
    </Card>
  );
}
