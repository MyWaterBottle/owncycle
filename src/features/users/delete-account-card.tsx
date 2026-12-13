"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

interface DeleteAccountCardProps {
  hasPassword: boolean;
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const INPUT_CLASS =
  "mt-1 min-h-11 w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm";

/**
 * Danger Zone: the first button only reveals the confirmation panel, and the
 * page never navigates until the server has confirmed the deletion.
 */
export function DeleteAccountCard({ hasPassword }: DeleteAccountCardProps) {
  const router = useRouter();
  // Synchronous lock: a double-tap must never fire two DELETEs.
  const inFlightRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Once the redirect is queued, the busy label must survive until unmount.
  const navigatedRef = useRef(false);

  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [confirmation, setConfirmation] = useState("");

  useEffect(() => {
    if (confirming) {
      panelRef.current?.focus();
    }
  }, [confirming]);

  const canSubmit =
    confirmation === "DELETE" &&
    (hasPassword ? password.length > 0 : email.trim().length > 0);

  async function handleDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || !canSubmit) return;
    inFlightRef.current = true;
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          confirmation,
          ...(hasPassword ? { password } : { email }),
        }),
      });

      if (!response.ok) {
        setError(await readErrorMessage(response));
        return;
      }

      navigatedRef.current = true;
      router.replace("/?deleted=1");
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

  return (
    <section className="rounded-2xl border border-danger-border bg-surface p-4 sm:p-5">
      <h2 className="text-base font-semibold tracking-tight text-danger">
        Danger Zone
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Deleting your account permanently erases every logged cycle, encrypted
        private note, partner sharing link, reminder, and active session. This
        cannot be undone.
      </p>

      {!confirming ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          className={`mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-danger-border bg-danger-soft px-4 text-sm font-medium text-danger transition hover:bg-danger hover:text-white motion-reduce:transition-none ${FOCUS_RING}`}
        >
          Delete account
        </button>
      ) : (
        <div
          ref={panelRef}
          tabIndex={-1}
          className="mt-3 rounded-xl border border-danger-border bg-danger-soft p-3"
        >
          <p className="text-sm text-danger">
            This is permanent. Confirm below to erase the account and all of its
            data.
          </p>

          <form onSubmit={handleDelete} className="mt-3 space-y-3">
            {hasPassword ? (
              <div>
                <label
                  htmlFor="delete-account-password"
                  className="text-sm font-medium text-ink"
                >
                  Current password
                </label>
                <input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={pending}
                  className={INPUT_CLASS}
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="delete-account-email"
                  className="text-sm font-medium text-ink"
                >
                  Type your account email to confirm
                </label>
                <input
                  id="delete-account-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={pending}
                  className={INPUT_CLASS}
                />
              </div>
            )}

            <div>
              <label
                htmlFor="delete-account-confirmation"
                className="text-sm font-medium text-ink"
              >
                Type DELETE to confirm
              </label>
              <input
                id="delete-account-confirmation"
                type="text"
                autoComplete="off"
                required
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                disabled={pending}
                className={INPUT_CLASS}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setPassword("");
                  setEmail("");
                  setConfirmation("");
                  setConfirming(false);
                }}
                disabled={pending}
                className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pending || !canSubmit}
                className={`inline-flex min-h-11 items-center justify-center rounded-xl bg-danger px-4 text-sm font-medium text-white transition hover:bg-danger-hover disabled:opacity-50 motion-reduce:transition-none ${FOCUS_RING}`}
              >
                {pending ? "Deleting account..." : "Delete account permanently"}
              </button>
            </div>
          </form>

          {error && (
            <p
              role="alert"
              className="mt-3 rounded-xl border border-danger-border bg-surface px-3 py-2 text-sm font-medium text-danger"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

async function readErrorMessage(response: Response): Promise<string> {
  if (response.status === 403) {
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string" && body.error.length > 0) {
        return body.error;
      }
    } catch {
      // Fall through to the generic message below.
    }
  }

  if (response.status === 429) {
    return "Too many attempts. Please try again later.";
  }

  return "Could not delete your account. Try again.";
}
