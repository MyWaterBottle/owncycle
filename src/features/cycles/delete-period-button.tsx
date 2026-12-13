"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

interface DeletePeriodButtonProps {
  periodId: string;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Two-step destructive action: the first tap only reveals the consequence copy.
 * The success state is never shown before the server answers 2xx.
 */
export function DeletePeriodButton({ periodId }: DeletePeriodButtonProps) {
  const router = useRouter();
  // Synchronous lock: a double-tap must never fire two DELETEs.
  const inFlightRef = useRef(false);
  const confirmRegionRef = useRef<HTMLDivElement>(null);
  // Once the redirect is queued, the busy label must survive until unmount.
  const navigatedRef = useRef(false);

  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Move focus into the confirmation so the consequence copy is announced.
  useEffect(() => {
    if (confirming) {
      confirmRegionRef.current?.focus();
    }
  }, [confirming]);

  async function handleDelete() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch(`/api/periods/${periodId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        setError(
          response.status === 404
            ? "This cycle no longer exists."
            : "Could not delete this cycle. Try again.",
        );
        return;
      }

      // Only claimed after the server confirmed the delete (2xx).
      setNotice("Cycle deleted.");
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

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => {
          setError(null);
          setNotice(null);
          setConfirming(true);
        }}
        className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-danger-border bg-danger-soft px-4 text-sm font-medium text-danger transition hover:bg-danger hover:text-white motion-reduce:transition-none ${FOCUS_RING}`}
      >
        Delete
      </button>
    );
  }

  return (
    <div
      ref={confirmRegionRef}
      tabIndex={-1}
      role="group"
      aria-label="Confirm deleting this cycle"
      className="w-full rounded-xl border border-danger-border bg-danger-soft p-3"
    >
      <p className="text-sm text-danger">
        Delete this cycle permanently? Flow entries and any private note will be
        removed.
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={pending}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={pending}
          className={`inline-flex min-h-11 items-center justify-center rounded-xl bg-danger px-4 text-sm font-medium text-white transition hover:bg-danger-hover disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
        >
          {pending ? "Deleting..." : "Confirm delete"}
        </button>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-danger-border bg-surface px-2.5 py-1.5 text-sm font-medium text-danger"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="mt-2 rounded-lg border border-shared-border bg-shared-soft px-2.5 py-1.5 text-sm text-shared"
        >
          {notice}
        </p>
      )}
    </div>
  );
}
