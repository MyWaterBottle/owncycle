"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

interface AcceptInviteButtonProps {
  token: string;
}

interface AcceptedRelationship {
  id: string;
  ownerDisplayName: string;
  createdAt: string;
}

const PRIMARY_BUTTON =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SECONDARY_LINK =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function AcceptInviteButton({ token }: AcceptInviteButtonProps) {
  const router = useRouter();
  // Synchronous guard: a double-tap must never post the same single-use token twice.
  const inFlightRef = useRef(false);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<AcceptedRelationship | null>(null);

  async function handleAccept() {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/invites/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      if (!response.ok) {
        setError(await readApiError(response));
        return;
      }

      const body = (await response.json()) as {
        relationship: AcceptedRelationship;
      };
      setAccepted(body.relationship);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  if (accepted) {
    return (
      <div
        role="status"
        className="space-y-3 rounded-xl border border-shared-border bg-shared-soft px-3.5 py-3 text-sm text-shared"
      >
        <p className="font-medium">
          You are linked with {accepted.ownerDisplayName}.
        </p>
        <p>
          Nothing is shared with you yet — that stays in the owner&apos;s hands.
        </p>
        <div className="flex flex-col gap-2">
          <Link
            href={`/partner/${accepted.id}`}
            // Prefetching would render the partner page (and log a summary view)
            // before the viewer ever taps anything.
            prefetch={false}
            className={PRIMARY_BUTTON}
          >
            Open shared view
          </Link>
          <Link
            href="/sharing"
            className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-shared-border bg-surface px-4 py-2.5 text-sm font-medium text-shared transition hover:bg-shared-soft motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Go to Sharing
          </Link>
          <Link href="/dashboard" className={SECONDARY_LINK}>
            Go to Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={handleAccept}
        disabled={pending}
        className={PRIMARY_BUTTON}
      >
        {pending ? "Accepting..." : "Accept invite"}
      </button>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {error}
        </p>
      )}
    </div>
  );
}

/** Maps the API failure to copy the visitor can act on. Never echoes the token. */
async function readApiError(response: Response): Promise<string> {
  if (response.status === 401) {
    return "Please sign in again to accept this invite.";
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
    // Non-JSON error body: fall back to generic copy.
  }
  return "Could not accept this invite. Ask the owner for a fresh link.";
}
