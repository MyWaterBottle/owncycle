"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

interface GapOverrideButtonProps {
  periodId: string;
  nextIncludeLongGap: boolean;
  label: string;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const BUTTON = `inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`;

/**
 * Confirms or undoes a long-gap override. The visible state only changes when
 * the server re-renders it (`router.refresh`), never optimistically.
 */
export function GapOverrideButton({
  periodId,
  nextIncludeLongGap,
  label,
}: GapOverrideButtonProps) {
  const router = useRouter();
  // Synchronous lock: a double-tap must never fire two PATCHes.
  const inFlightRef = useRef(false);

  const [pending, setPending] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // The label must not snap back to its idle form while the server render is
  // still in flight, so the refresh transition counts as busy.
  const busy = pending || isRefreshing;

  async function handleClick() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);

    try {
      const response = await fetch(`/api/periods/${periodId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ includeLongGap: nextIncludeLongGap }),
      });

      if (!response.ok) {
        setError(
          response.status === 404
            ? "This cycle no longer exists."
            : "Could not update the estimate. Try again.",
        );
        return;
      }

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
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        aria-busy={busy || undefined}
        className={BUTTON}
      >
        {busy ? "Saving..." : label}
      </button>
      {error && (
        <span
          role="alert"
          className="rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1.5 text-[13px] font-medium text-danger"
        >
          {error}
        </span>
      )}
    </span>
  );
}
