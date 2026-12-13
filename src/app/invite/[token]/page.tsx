import Link from "next/link";
import { AcceptInviteButton } from "@/features/sharing/accept-invite-button";
import { INVITE_TOKEN_PATTERN } from "@/features/sharing/invite-schemas";
import { mapAuthErrorCode } from "@/features/users/auth-schemas";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

interface InvitePageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string | string[] }>;
}

const SIGN_IN_LINK =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SIGN_UP_LINK =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export default async function InvitePage({
  params,
  searchParams,
}: InvitePageProps) {
  const { token } = await params;
  const query = await searchParams;
  const rawError = Array.isArray(query.error) ? query.error[0] : query.error;
  const authError = mapAuthErrorCode(rawError);

  // The token is only ever used to build a same-origin path. This page makes no
  // database call and mutates nothing, so a GET cannot reveal whether a link is
  // live — or who owns it — and a link preview cannot burn a one-time invite.
  const tokenIsWellFormed = INVITE_TOKEN_PATTERN.test(token);
  const nextPath = tokenIsWellFormed ? `/invite/${token}` : "/dashboard";
  const nextQuery = `?next=${encodeURIComponent(nextPath)}`;

  const session = await getSession();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10 sm:px-6">
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-sm font-medium text-ink-muted transition hover:text-ink motion-reduce:transition-none"
      >
        ← OwnCycle
      </Link>

      <section className="mt-4 rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Partner invite
        </h1>
        <p className="mt-2 text-sm text-ink-muted">
          Single-use invite · Sharing starts OFF until the owner turns on
          toggles. Private cycle notes are encrypted and can never be shared.
        </p>

        {authError && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            {authError}
          </p>
        )}

        {!tokenIsWellFormed ? (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-ink-muted"
          >
            This invite link is not valid. Ask the account owner for a fresh
            single-use link.
          </p>
        ) : session ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-ink-muted">
              You are signed in as{" "}
              <span className="break-all font-medium text-ink">
                {session.user.email}
              </span>
              . Accepting links this account to the owner so they can share with
              you later.
            </p>
            <AcceptInviteButton token={token} />
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-ink-muted">
              Sign in or create an account to accept this invite. Nothing is
              shared with you until the owner turns a toggle on.
            </p>
            <Link href={`/login${nextQuery}`} className={SIGN_IN_LINK}>
              Sign in to accept
            </Link>
            <Link href={`/signup${nextQuery}`} className={SIGN_UP_LINK}>
              Create an account
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
