import Link from "next/link";
import { Disclosure } from "@/components/ui/disclosure";
import { ReminderSettingsCard } from "@/features/reminders/reminder-settings-card";
import { getReminderSettingsForUser } from "@/features/reminders/reminders";
import { DeleteAccountCard } from "@/features/users/delete-account-card";
import { getAccountAuthProfile } from "@/features/users/delete-account";
import { SignOutButton } from "@/features/users/sign-out-button";
import { TrackingModeToggle } from "@/features/users/tracking-mode-toggle";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

const SHARING_LINK =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export default async function AccountPage() {
  const session = await requireSession();
  const { user } = session;
  const trackingEnabled = user.trackingEnabled !== false;
  const [reminderSettings, authProfile] = await Promise.all([
    getReminderSettingsForUser(user.id),
    getAccountAuthProfile(user.id),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Account
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          The details of the account that owns these cycles.
        </p>
      </div>

      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Profile
        </h2>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt className="text-ink-muted">Name</dt>
            <dd className="font-medium text-ink">{user.name}</dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-ink-muted">Email</dt>
            <dd className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <span className="break-all font-medium text-ink">
                {user.email}
              </span>
              {user.emailVerified ? (
                <span className="rounded-full border border-shared-border bg-shared-soft px-2.5 py-0.5 text-xs font-medium text-shared">
                  Verified
                </span>
              ) : (
                <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                  Not verified
                </span>
              )}
            </dd>
          </div>
        </dl>
      </section>

      <TrackingModeToggle trackingEnabled={trackingEnabled} />

      <ReminderSettingsCard
        initialSettings={reminderSettings}
        trackingEnabled={trackingEnabled}
      />

      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Sharing
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Private notes are encrypted at rest and never shared with partners —
          every partner toggle is on the Sharing page.
        </p>
        <Link href="/sharing" className={`${SHARING_LINK} mt-3`}>
          {trackingEnabled ? "Open sharing settings" : "Open shared cycles"}
        </Link>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className="text-[13px] text-ink-muted">Signed in on this device.</p>
          <SignOutButton />
        </div>
      </section>

      <Disclosure label="Delete account">
        <DeleteAccountCard hasPassword={authProfile.hasPassword} />
      </Disclosure>
    </div>
  );
}
