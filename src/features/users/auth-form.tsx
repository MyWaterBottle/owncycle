"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { authClient } from "@/lib/auth-client";
import {
  sanitizeNextPath,
  signInSchema,
  signUpSchema,
} from "@/features/users/auth-schemas";

interface AuthFormProps {
  mode: "signup" | "login";
  googleEnabled: boolean;
  initialError?: string | null;
  /** Server-sanitized post-auth destination; re-checked here before use. */
  redirectTo?: string;
  /** Signup only: preselects Viewer-only when arriving from a partner invite. */
  defaultTrackingEnabled?: boolean;
}

type FieldName = "name" | "email" | "password";

const TRACKING_MODES: ReadonlyArray<{
  value: boolean;
  label: string;
  description: string;
}> = [
  {
    value: true,
    label: "Track my own cycle",
    description: "Home, History and logging for your own cycles.",
  },
  {
    value: false,
    label: "View someone's shared cycle only",
    description: "Just the cycles shared with you. Change it anytime in Account.",
  },
];


interface ValidationIssue {
  path: readonly PropertyKey[];
  message: string;
}

/** Keeps the first message per field so inline errors match the Zod schema. */
function collectFieldErrors(
  issues: readonly ValidationIssue[],
): Partial<Record<FieldName, string>> {
  const fieldErrors: Partial<Record<FieldName, string>> = {};
  for (const issue of issues) {
    const field = issue.path[0];
    if (field !== "name" && field !== "email" && field !== "password") continue;
    fieldErrors[field] ??= issue.message;
  }
  return fieldErrors;
}

function inputClasses(hasError: boolean): string {
  return [
    "mt-1 min-h-11 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-base sm:text-sm text-ink placeholder:text-ink-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    hasError ? "border-danger" : "border-border-strong",
  ].join(" ");
}

interface TrackingModePickerProps {
  value: boolean;
  onChange: (next: boolean) => void;
  disabled: boolean;
}

/**
 * Two real radios, not a free-form field: the choice is part of the signup row
 * itself, so it must be announced and keyboard-navigable as a group.
 */
function TrackingModePicker({
  value,
  onChange,
  disabled,
}: TrackingModePickerProps) {
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !backward) return;

    event.preventDefault();
    const nextIndex = (index + (forward ? 1 : -1) + TRACKING_MODES.length) %
      TRACKING_MODES.length;
    onChange(TRACKING_MODES[nextIndex].value);
    optionRefs.current[nextIndex]?.focus();
  }

  return (
    <div>
      <p className="block text-sm font-medium text-ink-muted">
        How you plan to use OwnCycle
      </p>
      <div
        role="radiogroup"
        aria-label="How you plan to use OwnCycle"
        className="mt-1.5 grid gap-2"
      >
        {TRACKING_MODES.map((option, index) => {
          const selected = option.value === value;
          return (
            <button
              key={option.label}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className={[
                "flex min-h-11 items-start gap-3 rounded-xl border px-3.5 py-2.5 text-left transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                selected
                  ? "border-accent bg-accent-soft"
                  : "border-border-strong bg-surface hover:bg-surface-muted",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                  selected ? "border-accent-ink" : "border-border-strong"
                }`}
              >
                {selected && (
                  <span className="h-2 w-2 rounded-full bg-accent-ink" />
                )}
              </span>
              <span className="min-w-0">
                <span
                  className={`block text-sm font-medium ${
                    selected ? "text-accent-ink" : "text-ink"
                  }`}
                >
                  {option.label}
                </span>
                <span className="mt-0.5 block text-[13px] text-ink-muted">
                  {option.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function AuthForm({
  mode,
  googleEnabled,
  initialError = null,
  redirectTo = "/dashboard",
  defaultTrackingEnabled = true,
}: AuthFormProps) {
  const router = useRouter();
  // Synchronous lock prevents rapid double-taps from firing duplicate OAuth requests
  // that overwrite the __Secure-better-auth.state cookie mid-redirect.
  const inFlightRef = useRef(false);

  // Never forward the raw prop: a client-side caller could pass anything.
  const safeRedirect = sanitizeNextPath(redirectTo);
  const authErrorRedirect =
    safeRedirect === "/dashboard"
      ? "/login"
      : `/login?next=${encodeURIComponent(safeRedirect)}`;
  // Keep the destination across the login <-> signup switch.
  const nextQuery =
    safeRedirect === "/dashboard"
      ? ""
      : `?next=${encodeURIComponent(safeRedirect)}`;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [trackingEnabled, setTrackingEnabled] = useState(
    defaultTrackingEnabled,
  );
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<FieldName, string>>
  >({});
  const [pendingVerifyEmail, setPendingVerifyEmail] = useState<string | null>(
    null,
  );
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const isSignUp = mode === "signup";

  function updateField(field: FieldName, value: string) {
    if (field === "name") setName(value);
    else if (field === "email") setEmail(value);
    else setPassword(value);

    setFieldErrors((previous) => {
      if (previous[field] === undefined) return previous;
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current) return;

    setError(null);
    setNotice(null);
    setFieldErrors({});

    if (isSignUp) {
      const parsed = signUpSchema.safeParse({ name, email, password });
      if (!parsed.success) {
        const nextErrors = collectFieldErrors(parsed.error.issues);
        if (Object.keys(nextErrors).length > 0) {
          setFieldErrors(nextErrors);
        } else {
          setError("Please check your details and try again.");
        }
        return;
      }

      inFlightRef.current = true;
      setPending(true);
      try {
        const result = await authClient.signUp.email({
          name: parsed.data.name,
          email: parsed.data.email,
          password: parsed.data.password,
          trackingEnabled,
          callbackURL: safeRedirect,
        });

        if (result.error) {
          setError(
            "Could not create account. Please check your details and try again.",
          );
          return;
        }

        setPendingVerifyEmail(parsed.data.email);
        setNotice(
          "If this email is new, we sent a verification link to your inbox (check spam too). Already have an account? Log in using your existing sign-in method.",
        );
        setPassword("");
      } catch {
        setError("Network error. Please try again.");
      } finally {
        inFlightRef.current = false;
        setPending(false);
      }
      return;
    }

    const parsed = signInSchema.safeParse({ email, password });
    if (!parsed.success) {
      const nextErrors = collectFieldErrors(parsed.error.issues);
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
      } else {
        setError("Please check your details and try again.");
      }
      return;
    }

    inFlightRef.current = true;
    setPending(true);
    try {
      const result = await authClient.signIn.email({
        email: parsed.data.email,
        password: parsed.data.password,
        callbackURL: safeRedirect,
      });

      if (result.error) {
        if (result.error.code === "EMAIL_NOT_VERIFIED") {
          setPendingVerifyEmail(parsed.data.email);
          setNotice(
            "Your email is not verified yet. We sent a fresh verification link to your inbox.",
          );
          return;
        }
        if (result.error.code === "INVALID_EMAIL_OR_PASSWORD") {
          setError(
            googleEnabled
              ? "Invalid email or password. If you signed up with another sign-in provider, use that option above."
              : "Invalid email or password.",
          );
          return;
        }
        setError(
          googleEnabled
            ? "Invalid email or password. If you signed up with another sign-in provider, use that option above."
            : "Invalid email or password.",
        );
        return;
      }

      // createAuthClient() ships a default client redirectPlugin: when the
      // response carries `redirect`, it is already navigating, so pushing here
      // would race it and can land the user on /dashboard instead of the invite.
      const authRedirecting = Boolean(
        (result.data as { redirect?: boolean } | null | undefined)?.redirect,
      );
      if (!authRedirecting) {
        router.push(safeRedirect);
        router.refresh();
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  async function handleResendVerification() {
    if (!pendingVerifyEmail || inFlightRef.current) return;
    setError(null);
    inFlightRef.current = true;
    setPending(true);
    try {
      const result = await authClient.sendVerificationEmail({
        email: pendingVerifyEmail,
        callbackURL: safeRedirect,
      });
      if (result.error) {
        setError(
          "Could not send verification email. Please try again or use another sign-in method.",
        );
        return;
      }
      setNotice("Verification email sent. Check your inbox and spam folder.");
    } catch {
      setError("Could not send verification email. Please try again.");
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  async function handleGoogleSignIn() {
    if (inFlightRef.current) return;
    setError(null);
    setNotice(null);
    inFlightRef.current = true;
    setPending(true);
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL: safeRedirect,
        newUserCallbackURL: safeRedirect,
        errorCallbackURL: authErrorRedirect,
      });
      if (result.error) {
        setError("Google sign-in failed. Please try again.");
        inFlightRef.current = false;
        setPending(false);
      }
    } catch {
      setError("Google sign-in failed");
      inFlightRef.current = false;
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 sm:px-6 py-10">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-sm font-medium text-ink-muted transition hover:text-ink motion-reduce:transition-none"
      >
        ← OwnCycle
      </Link>

      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink">
        {isSignUp ? "Create your account" : "Log in to OwnCycle"}
      </h1>
      <p className="mt-2 text-sm text-ink-muted">
        {isSignUp
          ? "Your cycle data stays private unless you explicitly choose to share it."
          : googleEnabled
            ? "Welcome back. Enter your email and password or continue with Google."
            : "Welcome back. Enter your email and password."}
      </p>

      {googleEnabled && (
        <div className="mt-6">
          <button
            type="button"
            disabled={pending}
            onClick={handleGoogleSignIn}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none"
          >
            Continue with Google
          </button>

          {isSignUp && !trackingEnabled && (
            <p className="mt-2 text-[13px] text-ink-muted">
              Using Google? You can switch to Viewer-only mode anytime in
              Account.
            </p>
          )}

          <div className="my-5 flex items-center gap-3 text-xs text-ink-subtle">
            <span className="h-px flex-1 bg-border" />
            <span>or with email</span>
            <span className="h-px flex-1 bg-border" />
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={googleEnabled ? "space-y-4" : "mt-6 space-y-4"}
        noValidate
      >
        {isSignUp && (
          <TrackingModePicker
            value={trackingEnabled}
            onChange={setTrackingEnabled}
            disabled={pending}
          />
        )}

        {isSignUp && (
          <div>
            <label
              htmlFor="name"
              className="block text-sm font-medium text-ink-muted"
            >
              Name
            </label>
            <input
              id="name"
              name="name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(event) => updateField("name", event.target.value)}
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={fieldErrors.name ? "name-error" : undefined}
              className={inputClasses(Boolean(fieldErrors.name))}
              placeholder="Alex"
            />
            {fieldErrors.name && (
              <p id="name-error" className="mt-1 text-sm text-danger">
                {fieldErrors.name}
              </p>
            )}
          </div>
        )}

        <div>
          <label
            htmlFor="email"
            className="block text-sm font-medium text-ink-muted"
          >
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => updateField("email", event.target.value)}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? "email-error" : undefined}
            className={inputClasses(Boolean(fieldErrors.email))}
            placeholder="you@example.com"
          />
          {fieldErrors.email && (
            <p id="email-error" className="mt-1 text-sm text-danger">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="password"
            className="block text-sm font-medium text-ink-muted"
          >
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete={isSignUp ? "new-password" : "current-password"}
            required
            value={password}
            onChange={(event) => updateField("password", event.target.value)}
            aria-invalid={fieldErrors.password ? true : undefined}
            aria-describedby={
              fieldErrors.password ? "password-error" : undefined
            }
            className={inputClasses(Boolean(fieldErrors.password))}
            placeholder={isSignUp ? "At least 8 characters" : "••••••••"}
          />
          {fieldErrors.password && (
            <p id="password-error" className="mt-1 text-sm text-danger">
              {fieldErrors.password}
            </p>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            {error}
          </p>
        )}

        {notice && (
          <div
            role="status"
            className="space-y-2 rounded-xl border border-shared-border bg-shared-soft px-3.5 py-2.5 text-sm text-shared"
          >
            <p>{notice}</p>
            {pendingVerifyEmail && (
              <button
                type="button"
                disabled={pending}
                onClick={handleResendVerification}
                className="inline-flex min-h-11 items-center font-medium underline disabled:opacity-50"
              >
                Resend verification email
              </button>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={pending}
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none"
        >
          {pending ? "Please wait..." : isSignUp ? "Create account" : "Log in"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        {isSignUp ? (
          <>
            Already have an account?{" "}
            <Link
              href={`/login${nextQuery}`}
              className="inline-flex min-h-11 items-center font-medium text-ink underline"
            >
              Log in
            </Link>
          </>
        ) : (
          <>
            New to OwnCycle?{" "}
            <Link
              href={`/signup${nextQuery}`}
              className="inline-flex min-h-11 items-center font-medium text-ink underline"
            >
              Create an account
            </Link>
          </>
        )}
      </p>
    </main>
  );
}
