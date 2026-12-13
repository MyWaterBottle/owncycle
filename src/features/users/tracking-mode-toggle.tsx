"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { Card } from "@/components/ui/card";

interface TrackingModeToggleProps {
  trackingEnabled: boolean;
}

/**
 * Reversible Viewer-only mode (ADR 0017). Nothing is flipped locally until the
 * server confirms a 200: showing "Viewer-only" before the row is written would
 * be an optimistic privacy state.
 */
export function TrackingModeToggle({
  trackingEnabled,
}: TrackingModeToggleProps) {
  const router = useRouter();
  // Synchronous guard: a double-tap must never fire two overlapping writes.
  const inFlightRef = useRef(false);
  const labelId = useId();
  const descriptionId = useId();

  const [current, setCurrent] = useState(trackingEnabled);
  const [seenTrackingEnabled, setSeenTrackingEnabled] = useState(trackingEnabled);
  const [pending, setPending] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Render-phase prop sync, not an effect: the switch has to follow the server
  // value the moment router.refresh() lands, without painting a stale frame.
  if (trackingEnabled !== seenTrackingEnabled) {
    setSeenTrackingEnabled(trackingEnabled);
    setCurrent(trackingEnabled);
  }

  // The refresh re-renders the page, so the control stays busy until it lands.
  const busy = pending || isRefreshing;

  async function handleToggle() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch("/api/account/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackingEnabled: !current }),
      });

      if (!response.ok) {
        setError("Could not save that choice. Please try again.");
        return;
      }

      const body = (await response.json()) as { trackingEnabled: boolean };
      setCurrent(body.trackingEnabled);
      setNotice(
        body.trackingEnabled
          ? "Personal tracking is on. Home, History and logging are back."
          : "Viewer-only mode is on. Your saved cycles are still here.",
      );
      startRefresh(() => {
        router.refresh();
      });
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  return (
    <Card>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2
            id={labelId}
            className="text-base font-semibold tracking-tight text-ink"
          >
            How you use OwnCycle
          </h2>
          <p id={descriptionId} className="mt-1 text-sm text-ink-muted">
            {current
              ? "Tracking your own cycles: Home, History and logging are available."
              : "Viewer-only: the app focuses on cycles shared with you. Nothing of yours was deleted."}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={current}
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          aria-busy={busy}
          disabled={busy}
          onClick={handleToggle}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span
            className={`flex h-6 w-11 items-center rounded-full border transition-colors motion-reduce:transition-none ${
              current
                ? "border-accent bg-accent"
                : "border-border-strong bg-surface-muted"
            }`}
          >
            <span
              className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform motion-reduce:transition-none ${
                current ? "translate-x-[22px]" : "translate-x-0.5"
              }`}
            />
          </span>
        </button>
      </div>

      <p className="mt-2 text-[13px] font-medium text-ink">
        {current ? "Personal tracking on" : "Viewer-only · Personal tracking off"}
      </p>

      <p className="mt-1 text-[13px] text-ink-subtle">
        {busy
          ? "Saving..."
          : "Switching to Viewer-only hides Home, History and logging so shared cycles are easier to reach. Turning it back on shows every saved cycle again — nothing is ever deleted."}
      </p>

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
    </Card>
  );
}
