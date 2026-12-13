"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Disclosure } from "@/components/ui/disclosure";
import { SwitchRow } from "@/components/ui/switch-row";
import {
  INVITE_LABEL_MAX_LENGTH,
  INVITE_TTL_HOURS,
} from "@/features/sharing/invite-schemas";
import type {
  ActivePartnerDto,
  LinkedOwnerDto,
  PendingInviteDto,
  SharingOverviewDto,
} from "@/features/sharing/invites";
import type { AuditLogEntryDto, AuditLogResponseDto } from "@/features/sharing/audit";
import {
  hasAnySharingEnabled,
  isPartnerDetailAvailable,
  type SharingPreferencesDto,
} from "@/features/sharing/partner-schemas";

interface SharingPanelProps {
  initialData: SharingOverviewDto;
  initialAudit: AuditLogResponseDto;
  trackingEnabled: boolean;
}

interface CreatedInvite {
  inviteId: string;
  url: string;
  expiresAt: string;
}

const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const DESTRUCTIVE_BUTTON =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2 text-sm font-medium text-danger transition hover:bg-danger hover:text-white disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const INPUT_CLASSES =
  "mt-1 min-h-11 w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-base text-ink placeholder:text-ink-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm";

const AUDIT_ACTION_LABELS: Record<AuditLogEntryDto["action"], string> = {
  INVITE_ACCEPTED: "Invite accepted",
  PREFERENCES_UPDATED: "Sharing choices updated",
  PARTNER_REVOKED: "Access revoked",
  PARTNER_VIEWED_SUMMARY: "Summary viewed",
  PARTNER_VIEWED_DETAIL: "Detailed view opened",
};

/**
 * Timestamps are instants, not calendar dates. Formatting them in a fixed zone
 * keeps the server and client markup identical (no hydration mismatch) and the
 * label makes that zone explicit to the owner.
 */
const UTC_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${UTC_TIME_FORMATTER.format(date)} UTC`;
}

/** Maps an API failure to copy the owner can act on. Never echoes input back. */
async function readApiError(
  response: Response,
  fallback: string,
): Promise<string> {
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
    // Non-JSON error body: fall back to the caller's copy.
  }
  return fallback;
}

function viewerStatus(preferences: SharingPreferencesDto): {
  label: string;
  className: string;
} {
  if (isPartnerDetailAvailable(preferences)) {
    return {
      label: "Detail enabled",
      className: "border-shared-border bg-shared-soft text-shared",
    };
  }
  if (hasAnySharingEnabled(preferences)) {
    return {
      label: "Summary only",
      className: "border-shared-border bg-shared-soft text-shared",
    };
  }
  return {
    label: "Nothing shared",
    className: "border-border bg-surface-muted text-ink-muted",
  };
}

function LockIcon() {
  return (
    <svg
      className="mt-0.5 h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" />
      <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
    </svg>
  );
}

export function SharingPanel({
  initialData,
  initialAudit,
  trackingEnabled,
}: SharingPanelProps) {
  const router = useRouter();
  // Synchronous guards: a double-tap must never fire two overlapping writes.
  const createInFlightRef = useRef(false);
  const cancelInFlightRef = useRef(false);
  const leaveInFlightRef = useRef(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  const [pendingInvites, setPendingInvites] = useState<PendingInviteDto[]>(
    initialData.pendingInvites,
  );
  const [partners, setPartners] = useState<ActivePartnerDto[]>(
    initialData.activePartners,
  );
  const [linkedOwners, setLinkedOwners] = useState<LinkedOwnerDto[]>(
    initialData.linkedOwners,
  );

  const [seenData, setSeenData] = useState<SharingOverviewDto>(initialData);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [savingKeys, setSavingKeys] = useState<string[]>([]);
  // Synchronous guard: state has not updated yet inside the same tick, so a
  // fast double tap could otherwise send the same privacy choice twice.
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  // One preference write at a time: each PATCH answers with that partner's whole
  // preferences object, so overlapping saves can land out of order and revert
  // the choice the user just made.
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const [revokeTargetId, setRevokeTargetId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [leaveTargetId, setLeaveTargetId] = useState<string | null>(null);
  const [leavingId, setLeavingId] = useState<string | null>(null);

  const [audit, setAudit] = useState<AuditLogResponseDto>(initialAudit);
  const [seenAudit, setSeenAudit] = useState<AuditLogResponseDto>(initialAudit);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [auditNotice, setAuditNotice] = useState<{
    kind: "verified" | "broken";
    text: string;
  } | null>(null);

  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">(
    "idle",
  );
  const [error, setError] = useState<string | null>(null);

  // React's "adjust state when a prop changes" pattern, not an effect: the
  // refreshed prop must win, and recording it as seen converges in one render.
  if (initialData !== seenData) {
    setSeenData(initialData);
    setPendingInvites(initialData.pendingInvites);
    setPartners(initialData.activePartners);
    setLinkedOwners(initialData.linkedOwners);
  }

  if (initialAudit !== seenAudit) {
    setSeenAudit(initialAudit);
    setAudit(initialAudit);
  }

  const linkedCount = partners.length;
  const sharingViewerCount = partners.filter((partner) =>
    hasAnySharingEnabled(partner.preferences),
  ).length;
  const visibleEvents = showAllEvents ? audit.events : audit.events.slice(0, 5);
  const hasOwnerSharingData =
    linkedCount > 0 || pendingInvites.length > 0 || audit.events.length > 0;

  async function refreshAudit(): Promise<void> {
    try {
      const response = await fetch("/api/audit");
      if (!response.ok) return;
      const body = (await response.json()) as { audit: AuditLogResponseDto };
      setAudit(body.audit);
    } catch {
      // A stale log is not a privacy failure: the next action refreshes it.
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createInFlightRef.current) return;
    createInFlightRef.current = true;

    setCreating(true);
    setError(null);
    setCopyStatus("idle");

    try {
      const trimmedLabel = label.trim();
      const response = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: trimmedLabel.length > 0 ? trimmedLabel : null,
        }),
      });

      if (!response.ok) {
        setError(
          await readApiError(response, "Could not create an invite link."),
        );
        return;
      }

      const body = (await response.json()) as {
        invite: PendingInviteDto;
        invitePath: string;
      };

      // Only claimed after the server confirmed the row exists.
      setPendingInvites((previous) => [body.invite, ...previous]);
      setCreated({
        inviteId: body.invite.id,
        url: `${window.location.origin}${body.invitePath}`,
        expiresAt: body.invite.expiresAt,
      });
      setLabel("");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      createInFlightRef.current = false;
      setCreating(false);
    }
  }

  async function handleCopy() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopyStatus("copied");
    } catch {
      // Clipboard API needs a secure context: fall back to a manual selection.
      linkInputRef.current?.focus();
      linkInputRef.current?.select();
      setCopyStatus("manual");
    }
  }

  async function handleCancel(inviteId: string) {
    if (cancelInFlightRef.current) return;
    cancelInFlightRef.current = true;

    setCancellingId(inviteId);
    setError(null);

    try {
      const response = await fetch(`/api/invites/${inviteId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        setError(await readApiError(response, "Could not cancel that link."));
        return;
      }

      // Rows leave the list only after the server confirmed the revoke.
      setPendingInvites((previous) =>
        previous.filter((invite) => invite.id !== inviteId),
      );
      setCreated((previous) =>
        previous?.inviteId === inviteId ? null : previous,
      );
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      cancelInFlightRef.current = false;
      setCancellingId(null);
    }
  }

  async function handlePreferenceToggle(
    partner: ActivePartnerDto,
    field: keyof SharingPreferencesDto,
    next: boolean,
  ) {
    const key = `${partner.id}:${field}`;
    // Only this control locks; ignoring its own re-entry is what stops a double
    // tap from writing the same privacy choice twice.
    if (inFlightKeysRef.current.has(key)) return;

    inFlightKeysRef.current.add(key);
    setSavingKeys((previous) => [...previous, key]);
    setError(null);

    const run = saveChainRef.current.then(async (): Promise<void> => {
      try {
        const response = await fetch(`/api/partner/${partner.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [field]: next }),
        });

        if (!response.ok) {
          setError(
            await readApiError(response, "Could not save that sharing choice."),
          );
          return;
        }

        const body = (await response.json()) as {
          preferences: SharingPreferencesDto;
        };
        // Never optimistic: the switch only moves after the server said 200.
        setPartners((previous) =>
          previous.map((row) =>
            row.id === partner.id
              ? { ...row, preferences: body.preferences }
              : row,
          ),
        );
      } catch {
        setError("Network error. Please try again.");
      } finally {
        inFlightKeysRef.current.delete(key);
        setSavingKeys((previous) => previous.filter((item) => item !== key));
      }
    });

    saveChainRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }

  async function handleRevoke(partner: ActivePartnerDto) {
    if (revokingId !== null) return;

    setRevokingId(partner.id);
    setError(null);

    try {
      const response = await fetch(`/api/partner/${partner.id}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        setError(await readApiError(response, "Could not revoke that viewer."));
        return;
      }

      setPartners((previous) => previous.filter((row) => row.id !== partner.id));
      setRevokeTargetId(null);
      setExpandedId((previous) =>
        previous === partner.id ? null : previous,
      );
      await refreshAudit();
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setRevokingId(null);
    }
  }

  /** Viewer-side unlink: only this account's relationship can be closed. */
  async function handleLeave(owner: LinkedOwnerDto) {
    if (leaveInFlightRef.current) return;
    leaveInFlightRef.current = true;

    setLeavingId(owner.id);
    setError(null);

    try {
      const response = await fetch(`/api/partner/${owner.id}/leave`, {
        method: "POST",
      });

      if (!response.ok) {
        setError(
          await readApiError(response, "Could not stop viewing that account."),
        );
        return;
      }

      // The card only disappears once the server confirmed the revoke.
      setLinkedOwners((previous) =>
        previous.filter((row) => row.id !== owner.id),
      );
      setLeaveTargetId(null);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      leaveInFlightRef.current = false;
      setLeavingId(null);
    }
  }

  async function handleVerifyAudit() {
    if (verifying) return;
    setVerifying(true);

    try {
      const response = await fetch("/api/audit");
      if (!response.ok) {
        setAuditNotice({
          kind: "broken",
          text: await readApiError(
            response,
            "Could not verify the log right now.",
          ),
        });
        return;
      }

      const body = (await response.json()) as { audit: AuditLogResponseDto };
      setAudit(body.audit);

      if (body.audit.integrity.valid) {
        const count = body.audit.integrity.checkedCount;
        setAuditNotice({
          kind: "verified",
          text: `Chain verified · ${count} event${count === 1 ? "" : "s"}`,
        });
      } else {
        setAuditNotice({
          kind: "broken",
          text: `Chain broken at event #${
            body.audit.integrity.brokenAtSequence ?? "?"
          }. Treat this log as untrusted.`,
        });
      }
    } catch {
      setAuditNotice({
        kind: "broken",
        text: "Network error. Please try again.",
      });
    } finally {
      setVerifying(false);
    }
  }

  const sharedWithYouSection =
    linkedOwners.length > 0 || !trackingEnabled ? (
      <section className="rounded-2xl border border-shared-border bg-shared-soft p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Shared with you
        </h2>
        <p className="mt-1 text-sm text-shared">
          You see only what each account chose to share.
        </p>

        {linkedOwners.length === 0 ? (
          <div className="mt-3 rounded-xl border border-border bg-surface p-3.5">
            <p className="text-sm font-medium text-ink">
              Nothing shared with you yet
            </p>
            <p className="mt-1 text-[13px] text-ink-muted">
              When someone sends you a single-use invite link, open it while
              signed in and choose Accept.
            </p>
            <Link
              href="/account"
              className={`${SECONDARY_BUTTON} mt-3`}
            >
              Track my own cycle instead
            </Link>
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {linkedOwners.map((owner) => {
              const confirming = leaveTargetId === owner.id;
              const leaving = leavingId === owner.id;

              return (
                <li
                  key={owner.id}
                  className="rounded-xl border border-border bg-surface p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">
                        {owner.ownerDisplayName}
                      </p>
                      <p className="mt-0.5 text-[13px] text-ink-muted">
                        Linked{" "}
                        <time
                          dateTime={owner.createdAt}
                          className="tabular-nums"
                        >
                          {formatUtcTime(owner.createdAt)}
                        </time>
                      </p>
                    </div>
                    <Link
                      href={`/partner/${owner.id}`}
                      // A prefetch would render the partner page ahead of the tap
                      // and log a phantom PARTNER_VIEWED_SUMMARY audit event.
                      prefetch={false}
                      className={SECONDARY_BUTTON}
                    >
                      Open shared view
                    </Link>
                  </div>

                  <div className="mt-2 border-t border-border pt-2">
                    {confirming ? (
                      <div className="rounded-xl border border-danger-border bg-danger-soft p-3">
                        <p className="text-sm text-danger">
                          Stop viewing {owner.ownerDisplayName}? You can only
                          rejoin if they send you a new invite link.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setLeaveTargetId(null)}
                            disabled={leaving}
                            className={SECONDARY_BUTTON}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLeave(owner)}
                            disabled={leaving}
                            className={DESTRUCTIVE_BUTTON}
                          >
                            {leaving ? "Leaving..." : "Confirm leave"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLeaveTargetId(owner.id)}
                        disabled={leaving}
                        className={DESTRUCTIVE_BUTTON}
                      >
                        Stop viewing
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    ) : null;

  const statusBanner =
    linkedCount === 0 ? (
      <section className="rounded-2xl border border-private-border bg-private-soft p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <svg
            className="h-4 w-4 shrink-0 text-private"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" />
            <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
          </svg>
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Sharing is OFF — your data is completely private
          </h2>
        </div>
        <p className="mt-2 text-sm text-private">
          No viewer is linked. You can create one single-use link below.
        </p>
      </section>
    ) : sharingViewerCount === 0 ? (
      <section className="rounded-2xl border border-private-border bg-private-soft p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Linked with {linkedCount} viewer{linkedCount === 1 ? "" : "s"} · All
          sharing toggles are OFF
        </h2>
        <p className="mt-2 text-sm text-private">
          A linked viewer can open the partner view but still sees nothing.
        </p>
      </section>
    ) : (
      <section className="rounded-2xl border border-shared-border bg-shared-soft p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Sharing ON with {sharingViewerCount} of {linkedCount} linked viewer
          {linkedCount === 1 ? "" : "s"}
        </h2>
        <p className="mt-2 text-sm text-shared">
          Only the toggles you turned on are visible to a viewer. Everything else
          stays private.
        </p>
      </section>
    );

  const linkedViewersSection =
    linkedCount > 0 ? (
      <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold tracking-tight text-ink">
            Linked viewers
          </h2>
          <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted tabular-nums">
            {linkedCount}
          </span>
        </div>
        <p className="mt-1 text-sm text-ink-muted">
          Each viewer has their own toggles.
        </p>

        <ul className="mt-3 divide-y divide-border">
          {partners.map((partner) => {
            const expanded = expandedId === partner.id;
            const status = viewerStatus(partner.preferences);
            const keyFor = (field: keyof SharingPreferencesDto) =>
              `${partner.id}:${field}`;
            const saving = savingKeys.some((key) =>
              key.startsWith(`${partner.id}:`),
            );
            const panelId = `viewer-${partner.id}`;
            const revokePending = revokeTargetId === partner.id;
            const revoking = revokingId === partner.id;

            return (
              <li key={partner.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {partner.partnerName}
                    </p>
                    <p className="mt-0.5 break-all text-[13px] text-ink-muted">
                      {partner.partnerEmailMasked}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.className}`}
                    >
                      {status.label}
                    </span>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => setExpandedId(expanded ? null : partner.id)}
                      className={SECONDARY_BUTTON}
                    >
                      {expanded ? "Done" : "Manage"}
                    </button>
                  </div>
                </div>

                {expanded && (
                  <div
                    id={panelId}
                    className="mt-3 rounded-xl border border-border bg-surface-muted/40 p-3.5"
                  >
                    {/* Announced, not repeated: each saving row prints its own label. */}
                    <p role="status" className="sr-only">
                      {saving ? "Saving…" : ""}
                    </p>

                    <Disclosure label="What this partner can see">
                      <div className="divide-y divide-border">
                        <SwitchRow
                          tone="shared"
                          label="Cycle timing estimate"
                          description="Shows whether a period is logged as ongoing and the estimated window. Raw dates stay private."
                          checked={partner.preferences.shareCycleTiming}
                          pending={savingKeys.includes(
                            keyFor("shareCycleTiming"),
                          )}
                          onChange={() =>
                            handlePreferenceToggle(
                              partner,
                              "shareCycleTiming",
                              !partner.preferences.shareCycleTiming,
                            )
                          }
                        />
                        <SwitchRow
                          tone="shared"
                          label="Heavy-flow heads-up"
                          description="Shows only whether one day in the current period is marked heavy."
                          checked={partner.preferences.shareHeavyFlowHeadsUp}
                          pending={savingKeys.includes(
                            keyFor("shareHeavyFlowHeadsUp"),
                          )}
                          onChange={() =>
                            handlePreferenceToggle(
                              partner,
                              "shareHeavyFlowHeadsUp",
                              !partner.preferences.shareHeavyFlowHeadsUp,
                            )
                          }
                        />
                      </div>

                      <div className="mt-4 rounded-xl border border-border bg-surface-muted/60 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-ink">
                            Detailed view
                          </p>
                          <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                            Off by default
                          </span>
                        </div>

                        <SwitchRow
                          tone="shared"
                          label="Allow detailed view"
                          description="Unlocks the two fields below. Nothing is shown until you also pick a field."
                          checked={partner.preferences.shareDetailView}
                          pending={savingKeys.includes(
                            keyFor("shareDetailView"),
                          )}
                          onChange={() =>
                            handlePreferenceToggle(
                              partner,
                              "shareDetailView",
                              !partner.preferences.shareDetailView,
                            )
                          }
                        />

                        {partner.preferences.shareDetailView && (
                          <div className="divide-y divide-border border-t border-border">
                            <SwitchRow
                              tone="shared"
                              label="Period dates"
                              description="Shares start and end dates for the 12 most recent cycles."
                              checked={partner.preferences.shareDetailDates}
                              pending={savingKeys.includes(
                                keyFor("shareDetailDates"),
                              )}
                              onChange={() =>
                                handlePreferenceToggle(
                                  partner,
                                  "shareDetailDates",
                                  !partner.preferences.shareDetailDates,
                                )
                              }
                            />
                            <SwitchRow
                              tone="shared"
                              label="Per-day flow levels"
                              description="Shares the flow level marked on each day."
                              checked={partner.preferences.shareDetailFlow}
                              pending={savingKeys.includes(
                                keyFor("shareDetailFlow"),
                              )}
                              onChange={() =>
                                handlePreferenceToggle(
                                  partner,
                                  "shareDetailFlow",
                                  !partner.preferences.shareDetailFlow,
                                )
                              }
                            />
                          </div>
                        )}

                        <Badge tone="private" className="mt-2">
                          Private cycle notes are encrypted at rest and can never
                          be shared
                        </Badge>
                      </div>
                    </Disclosure>

                    <div className="mt-4 border-t border-border pt-3">
                      {revokePending ? (
                        <div className="rounded-xl border border-danger-border bg-danger-soft p-3">
                          <p className="text-sm text-danger">
                            Revoke {partner.partnerName}&apos;s access? They will
                            be blocked on their next request.
                          </p>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => setRevokeTargetId(null)}
                              disabled={revoking}
                              className={SECONDARY_BUTTON}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevoke(partner)}
                              disabled={revoking}
                              className={DESTRUCTIVE_BUTTON}
                            >
                              {revoking ? "Revoking..." : "Confirm revoke"}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRevokeTargetId(partner.id)}
                          disabled={revoking}
                          className={DESTRUCTIVE_BUTTON}
                        >
                          Revoke access
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    ) : null;

  const inviteSection = (
    <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="text-base font-semibold tracking-tight text-ink">
        Invite someone
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Send one single-use link to one trusted person. Sharing starts OFF and
        stays off until you turn a toggle on.
      </p>

      <form onSubmit={handleCreate} className="mt-4 space-y-3" noValidate>
        <Disclosure label="Add a label (optional)">
          <label
            htmlFor="invite-label"
            className="block text-sm font-medium text-ink-muted"
          >
            Label
          </label>
          <input
            id="invite-label"
            name="invite-label"
            type="text"
            maxLength={INVITE_LABEL_MAX_LENGTH}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g., Alex"
            className={INPUT_CLASSES}
          />
        </Disclosure>

        <button type="submit" disabled={creating} className={PRIMARY_BUTTON}>
          {creating ? "Creating..." : "Create single-use invite link"}
        </button>
      </form>

      <p className="mt-3 text-[13px] text-ink-muted">
        Single-use · Expires in {INVITE_TTL_HOURS} hours
      </p>

      {created && (
        <div className="mt-4 rounded-xl border border-border bg-surface-muted p-3.5">
          <p className="text-xs font-medium tracking-wider text-ink-muted uppercase">
            One-time invite link
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              ref={linkInputRef}
              type="text"
              readOnly
              value={created.url}
              aria-label="Invite link"
              onFocus={(event) => event.currentTarget.select()}
              className="min-h-11 w-full flex-1 rounded-xl border border-border-strong bg-surface px-3 py-2 font-mono text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm"
            />
            <button
              type="button"
              onClick={handleCopy}
              className={SECONDARY_BUTTON}
            >
              Copy
            </button>
          </div>
          <p className="mt-2 text-[13px] text-ink-muted">
            Expires{" "}
            <time dateTime={created.expiresAt} className="tabular-nums">
              {formatUtcTime(created.expiresAt)}
            </time>
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            Shown once for security — copy it now. We store only a hash of this
            link, so it cannot be shown again.
          </p>
          {copyStatus !== "idle" && (
            <p role="status" className="mt-2 text-[13px] font-medium text-shared">
              {copyStatus === "copied"
                ? "Copied"
                : "Press Ctrl/Cmd + C to copy the selected link"}
            </p>
          )}
        </div>
      )}

      <div className="mt-4 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">Pending links</h3>
          <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted tabular-nums">
            {pendingInvites.length}
          </span>
        </div>

        {pendingInvites.length === 0 ? (
          <p className="mt-2 text-[13px] text-ink-muted">
            No pending links right now.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {pendingInvites.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">
                    {invite.label ?? "Invite link"}
                  </p>
                  <p className="mt-0.5 text-[13px] text-ink-muted">
                    Expires{" "}
                    <time dateTime={invite.expiresAt} className="tabular-nums">
                      {formatUtcTime(invite.expiresAt)}
                    </time>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCancel(invite.id)}
                  disabled={cancellingId !== null}
                  aria-label={`Cancel invite ${invite.label ?? "link"}`}
                  className={DESTRUCTIVE_BUTTON}
                >
                  {cancellingId === invite.id ? "Cancelling..." : "Cancel"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );

  const auditSection = (
    <Disclosure
      label="Partner access log"
      className="rounded-2xl border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-ink">What this log records</p>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-private-border bg-private-soft px-2.5 py-0.5 text-xs font-medium text-private">
          <LockIcon />
          Owner only
        </span>
      </div>
      <p className="mt-1 text-[13px] text-ink-muted">
        Every view, choice change and revoke, chained with SHA-256. It records
        who did what and when — never any health data.
      </p>

      {auditNotice ? (
        <p
          role={auditNotice.kind === "broken" ? "alert" : "status"}
          className={`mt-3 rounded-xl border px-3.5 py-2.5 text-sm ${
            auditNotice.kind === "broken"
              ? "border-danger-border bg-danger-soft text-danger"
              : "border-shared-border bg-shared-soft text-shared"
          }`}
        >
          {auditNotice.text}
        </p>
      ) : (
        !audit.integrity.valid && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            Chain broken at event #{audit.integrity.brokenAtSequence ?? "?"}.
            Treat this log as untrusted.
          </p>
        )
      )}

      {audit.events.length === 0 ? (
        <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-[13px] text-ink-muted">
          No events yet. Accepting an invite creates the first one.
        </p>
      ) : (
        <>
          <ol className="mt-3 divide-y divide-border">
            {visibleEvents.map((event) => (
              <li
                key={event.id}
                className="flex flex-wrap items-baseline justify-between gap-2 py-2.5"
              >
                <div className="min-w-0">
                  <p className="text-sm text-ink">
                    <span className="tabular-nums text-ink-subtle">
                      #{event.sequence}
                    </span>{" "}
                    {AUDIT_ACTION_LABELS[event.action]}
                  </p>
                  <p className="mt-0.5 text-[13px] text-ink-muted">
                    {event.actorRole === "owner"
                      ? "You"
                      : event.actorDisplayName}
                  </p>
                </div>
                <time
                  dateTime={event.createdAt}
                  className="text-[13px] tabular-nums text-ink-subtle"
                >
                  {formatUtcTime(event.createdAt)}
                </time>
              </li>
            ))}
          </ol>

          {audit.events.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAllEvents((previous) => !previous)}
              className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-accent-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {showAllEvents
                ? "Show fewer events"
                : `Show all ${audit.events.length} events`}
            </button>
          )}

          {audit.totalCount > audit.events.length && (
            <p className="mt-1 text-[13px] text-ink-subtle">
              Showing the newest {audit.events.length} of {audit.totalCount}{" "}
              events.
            </p>
          )}
        </>
      )}

      <button
        type="button"
        onClick={handleVerifyAudit}
        disabled={verifying}
        className={`${SECONDARY_BUTTON} mt-3`}
      >
        {verifying ? "Verifying..." : "Verify log integrity"}
      </button>

      <p className="mt-2 text-[13px] text-ink-subtle">
        Verifies every link against edits or gaps (server-trusted; see ADR 0010).
      </p>
    </Disclosure>
  );

  return (
    <div className="space-y-6">
      {/* Viewer-only mode leads with the shared cycles: one tap, no scrolling. */}
      {sharedWithYouSection}

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {error}
        </p>
      )}

      {trackingEnabled ? (
        <>
          {statusBanner}
          {linkedViewersSection}
          {inviteSection}
          {auditSection}
        </>
      ) : hasOwnerSharingData ? (
        // An existing owner who switched to Viewer-only keeps a way to revoke
        // access and verify their own audit log, collapsed out of the way.
        <details className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            Your own sharing settings
          </summary>
          <div className="mt-4 space-y-6">
            {statusBanner}
            {linkedViewersSection}
            {inviteSection}
            {auditSection}
          </div>
        </details>
      ) : null}

      <Link
        href="/account"
        className="flex min-h-11 items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="font-medium text-ink">Account</span>
        <span className="text-ink-muted">
          {trackingEnabled
            ? "Sign out or review your email"
            : "Switch on personal tracking or sign out"}
        </span>
      </Link>
    </div>
  );
}
