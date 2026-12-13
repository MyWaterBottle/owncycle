import Link from "next/link";

const BACK_LINK =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * One card for "no such owner", "never linked" and "revoked": a 404 that looked
 * different per case would confirm which accounts exist.
 */
export default function PartnerViewNotFound() {
  return (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="text-base font-semibold tracking-tight text-ink">
        Access unavailable
      </h2>
      <p className="mt-2 text-sm text-ink-muted">
        This partner view is not available for your account. A link only works
        for the person who accepted it, and it stops working when the owner
        revokes it.
      </p>
      <Link href="/sharing" className={`${BACK_LINK} mt-4`}>
        Back to Sharing
      </Link>
    </section>
  );
}
