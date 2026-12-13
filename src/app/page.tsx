import Link from "next/link";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const primaryLinkClass =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none";

const secondaryLinkClass =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none";

interface HomeProps {
  searchParams?: Promise<{ deleted?: string }>;
}

export default async function Home({ searchParams }: HomeProps) {
  const [session, params] = await Promise.all([getSession(), searchParams]);
  const showDeletedNotice = !session && params?.deleted === "1";

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 sm:px-6 py-10">
      <h1 className="text-3xl font-semibold tracking-tight text-ink">
        OwnCycle
      </h1>
      <p className="mt-3 text-ink-muted">
        Privacy-first period tracker with optional partner sharing.
      </p>

      {showDeletedNotice && (
        <p
          role="status"
          className="mt-6 rounded-xl border border-shared-border bg-shared-soft px-4 py-3 text-sm text-shared"
        >
          Your account and data have been permanently deleted.
        </p>
      )}

      <div className="mt-8 flex flex-col gap-3">
        {session ? (
          <Link href="/dashboard" className={primaryLinkClass}>
            Open dashboard
          </Link>
        ) : (
          <>
            <Link href="/signup" className={primaryLinkClass}>
              Create account
            </Link>
            <Link href="/login" className={secondaryLinkClass}>
              Log in
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
