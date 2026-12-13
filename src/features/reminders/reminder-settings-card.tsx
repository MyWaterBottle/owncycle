"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Card } from "@/components/ui/card";
import { Disclosure } from "@/components/ui/disclosure";
import { SwitchRow } from "@/components/ui/switch-row";
import {
  DISCREET_REMINDER_BODY,
  LATE_DESCRIPTIVE_BODY,
  UPCOMING_DESCRIPTIVE_BODY,
} from "@/features/reminders/reminder-engine";
import type {
  ReminderDeviceDto,
  ReminderPreferencesDto,
  ReminderSettingsDto,
  UpdateReminderPreferencesInput,
} from "@/features/reminders/reminder-schemas";

interface ReminderSettingsCardProps {
  initialSettings: ReminderSettingsDto;
  trackingEnabled: boolean;
}

const BUTTON_PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const BUTTON_SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const BUTTON_DESTRUCTIVE_SOFT =
  "inline-flex min-h-11 items-center justify-center rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2 text-sm font-medium text-danger transition hover:bg-danger hover:text-white disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const INPUT_CLASSES =
  "mt-1 min-h-11 w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-base text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:text-sm";

const UTC_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

type ReminderField =
  | "enabled"
  | "upcomingEnabled"
  | "upcomingLeadDays"
  | "lateEnabled"
  | "preferredHourLocal"
  | "timezone"
  | "showReminderDetails";

function formatUtcTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${UTC_TIME_FORMATTER.format(date)} UTC`;
}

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

function getDeviceTimezone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function detectDeviceLabel(): string {
  const userAgent = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iPhone or iPad";
  if (/Android/i.test(userAgent)) return "Android device";
  if (/Macintosh/i.test(userAgent)) return "Mac";
  if (/Windows/i.test(userAgent)) return "Windows PC";
  return "This browser";
}

function urlBase64ToUint8Array(
  base64String: string,
): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

interface DeviceEnvironment {
  supported: boolean | null;
  isIos: boolean;
  isStandalone: boolean;
  timezone: string | null;
}

const SERVER_DEVICE_ENVIRONMENT: DeviceEnvironment = {
  supported: null,
  isIos: false,
  isStandalone: false,
  timezone: null,
};

// Cached so `useSyncExternalStore` always gets the same snapshot reference and
// the server/hydration render stays identical to the first client render.
let cachedDeviceEnvironment: DeviceEnvironment | null = null;

function readDeviceEnvironment(): DeviceEnvironment {
  if (typeof window === "undefined") {
    return SERVER_DEVICE_ENVIRONMENT;
  }
  if (cachedDeviceEnvironment) {
    return cachedDeviceEnvironment;
  }

  cachedDeviceEnvironment = {
    supported:
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in navigator,
    isIos: /iPhone|iPad|iPod/i.test(navigator.userAgent),
    isStandalone:
      window.matchMedia?.("(display-mode: standalone)").matches ??
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    timezone: getDeviceTimezone(),
  };
  return cachedDeviceEnvironment;
}

function subscribeDeviceEnvironment(): () => void {
  return () => {};
}

export function ReminderSettingsCard({
  initialSettings,
  trackingEnabled,
}: ReminderSettingsCardProps) {
  const leadSelectId = useId();
  const hourSelectId = useId();

  const [preferences, setPreferences] = useState<ReminderPreferencesDto>(
    initialSettings.preferences,
  );
  const [devices, setDevices] = useState<ReminderDeviceDto[]>(
    initialSettings.devices,
  );
  const [pendingFields, setPendingFields] = useState<ReminderField[]>([]);
  // Synchronous guard: state is not updated yet inside the same tick, so a
  // double tap could otherwise fire two writes for one field.
  const inFlightFieldsRef = useRef<Set<ReminderField>>(new Set());
  // One write at a time: every PATCH answers with the whole preferences
  // object, so two overlapping saves can land out of order and silently
  // revert the other field the user just changed.
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  // The zone this mount already tried to save, so a failed save or a re-render
  // cannot retry in a loop against the same device value.
  const syncedTimezoneRef = useRef<string | null>(null);
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [testPending, setTestPending] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const environment = useSyncExternalStore(
    subscribeDeviceEnvironment,
    readDeviceEnvironment,
    () => SERVER_DEVICE_ENVIRONMENT,
  );

  const [deviceState, setDeviceState] = useState<
    "unknown" | "subscribed" | "unsubscribed"
  >("unknown");

  useEffect(() => {
    if (!environment.supported) {
      return;
    }

    let cancelled = false;
    navigator.serviceWorker
      .getRegistration("/sw.js")
      .then(async (registration) => {
        const subscription = await registration?.pushManager.getSubscription();
        if (!cancelled) {
          setDeviceState(subscription ? "subscribed" : "unsubscribed");
        }
      })
      .catch(() => {
        if (!cancelled) setDeviceState("unsubscribed");
      });

    return () => {
      cancelled = true;
    };
  }, [environment.supported]);

  function isSaving(field: ReminderField): boolean {
    return pendingFields.includes(field);
  }

  const applyPreferences = useCallback(
    async (
      field: ReminderField,
      input: UpdateReminderPreferencesInput,
    ): Promise<boolean> => {
      if (inFlightFieldsRef.current.has(field)) return false;
      inFlightFieldsRef.current.add(field);
      setPendingFields((previous) => [...previous, field]);
      setError(null);
      setNotice(null);

      const run = saveChainRef.current.then(async (): Promise<boolean> => {
        try {
          const response = await fetch("/api/reminders/preferences", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          });

          if (!response.ok) {
            setError(
              await readApiError(response, "Could not save that reminder choice."),
            );
            return false;
          }

          const body = (await response.json()) as {
            preferences: ReminderPreferencesDto;
          };
          // Never optimistic: the switches move only after the server says 200.
          setPreferences(body.preferences);
          return true;
        } catch {
          setError("Network error. Please try again.");
          return false;
        } finally {
          inFlightFieldsRef.current.delete(field);
          setPendingFields((previous) =>
            previous.filter((item) => item !== field),
          );
        }
      });

      saveChainRef.current = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    [],
  );

  // Reminders fire on the saved zone's clock, so travelling must move it with the
  // device — without a repeat loop when the save fails or a switch re-renders.
  useEffect(() => {
    const deviceTimezone = environment.timezone;
    if (!deviceTimezone) return;
    if (!preferences.enabled) return;
    if (deviceTimezone === preferences.timezone) return;
    if (syncedTimezoneRef.current === deviceTimezone) return;
    if (inFlightFieldsRef.current.has("timezone")) return;

    syncedTimezoneRef.current = deviceTimezone;
    void applyPreferences("timezone", { timezone: deviceTimezone }).then(
      (saved) => {
        if (saved) {
          setNotice(`Timezone updated to ${deviceTimezone}.`);
        }
      },
    );
  }, [
    applyPreferences,
    environment.timezone,
    preferences.enabled,
    preferences.timezone,
  ]);

  async function enableOnThisDevice() {
    if (deviceBusy) return;
    const vapidPublicKey = initialSettings.vapidPublicKey;
    if (!initialSettings.pushConfigured || !vapidPublicKey) {
      setError("Push notifications are not configured on this server yet.");
      return;
    }

    setDeviceBusy(true);
    setError(null);
    setNotice(null);

    try {
      if (!environment.supported) {
        setError(
          "This browser cannot receive push notifications. On iPhone or iPad, add OwnCycle to your Home Screen first.",
        );
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setError(
          "Notifications were not allowed. You can allow them in your browser settings and try again.",
        );
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
      });
      await navigator.serviceWorker.ready;

      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        }));

      const json = subscription.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!p256dh || !auth) {
        setError(
          "This browser did not return a usable subscription. Please try again.",
        );
        return;
      }

      const response = await fetch("/api/reminders/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: subscription.endpoint,
          keys: { p256dh, auth },
          deviceLabel: detectDeviceLabel(),
        }),
      });

      if (!response.ok) {
        setError(
          await readApiError(
            response,
            "Could not turn on notifications for this device.",
          ),
        );
        return;
      }

      const body = (await response.json()) as { device: ReminderDeviceDto };
      setDevices((previous) => [
        body.device,
        ...previous.filter((device) => device.id !== body.device.id),
      ]);
      setDeviceState("subscribed");

      const timezone = getDeviceTimezone();
      let timezoneNote = "";
      if (timezone && timezone !== preferences.timezone) {
        const saved = await applyPreferences("timezone", { timezone });
        if (!saved) {
          timezoneNote =
            " The timezone could not be saved; you can set it below.";
        }
      }
      setNotice(`Notifications are on for this device.${timezoneNote}`);
    } catch {
      setError(
        "Could not enable notifications on this device. Please try again.",
      );
    } finally {
      setDeviceBusy(false);
    }
  }

  async function refreshDeviceList() {
    try {
      const response = await fetch("/api/reminders/preferences");
      if (!response.ok) return;
      const body = (await response.json()) as ReminderSettingsDto;
      setPreferences(body.preferences);
      setDevices(body.devices);
    } catch {
      // A stale device list is harmless; the next action refreshes it.
    }
  }

  async function disableOnThisDevice() {
    if (deviceBusy) return;
    setDeviceBusy(true);
    setError(null);
    setNotice(null);

    try {
      const registration = await navigator.serviceWorker.getRegistration(
        "/sw.js",
      );
      const subscription = await registration?.pushManager.getSubscription();

      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        const response = await fetch("/api/reminders/subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
        if (!response.ok) {
          setError(
            await readApiError(
              response,
              "Could not turn off notifications for this device.",
            ),
          );
          return;
        }
      }

      setDeviceState("unsubscribed");
      await refreshDeviceList();
      setNotice("Notifications are off for this device.");
    } catch {
      setError(
        "Could not turn off notifications for this device. Please try again.",
      );
    } finally {
      setDeviceBusy(false);
    }
  }

  async function removeDevice(deviceId: string) {
    if (removingId !== null) return;
    setRemovingId(deviceId);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch("/api/reminders/subscriptions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deviceId }),
      });
      if (!response.ok) {
        setError(
          await readApiError(response, "Could not remove that device."),
        );
        return;
      }

      setDevices((previous) =>
        previous.filter((device) => device.id !== deviceId),
      );
      setNotice("That device will no longer receive reminders.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setRemovingId(null);
    }
  }

  async function sendTestNotification() {
    if (testPending) return;
    setTestPending(true);
    setError(null);
    setNotice(null);

    try {
      const response = await fetch("/api/reminders/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });

      if (response.status === 503) {
        setError("Push notifications are not configured on this server yet.");
        return;
      }
      if (response.status === 400) {
        setError(
          await readApiError(response, "Turn on notifications on a device first."),
        );
        return;
      }
      if (!response.ok) {
        setError(
          await readApiError(response, "Could not send a test notification."),
        );
        return;
      }

      const body = (await response.json()) as {
        sentCount: number;
        prunedCount: number;
      };
      if (body.sentCount === 0) {
        setError(
          "No test notification was delivered. The device may need to be re-enabled.",
        );
      } else {
        setNotice(
          `Test notification sent to ${body.sentCount} device${
            body.sentCount === 1 ? "" : "s"
          }.`,
        );
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setTestPending(false);
    }
  }

  const deviceCheckPending =
    environment.supported === null || deviceState === "unknown";

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold tracking-tight text-ink">
          Cycle reminders
        </h2>
        <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-muted">
          Opt-in
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        Gentle reminders on this device. Off until you turn them on. Lock-screen
        text never includes dates, flow levels, notes, or medical advice.
      </p>

      {!trackingEnabled ? (
        <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-sm text-ink-muted">
          Cycle reminders are paused in Viewer-only mode. Your saved reminder
          choices stay intact and come back when personal tracking is on.
        </p>
      ) : (
        <>
          {!initialSettings.pushConfigured && (
            <p className="mt-3 rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-[13px] text-ink-muted">
              Push notifications are not configured on this server yet. You can
              still save your reminder choices.
            </p>
          )}

          <div className="mt-2 border-t border-border">
            <SwitchRow
              label="All reminders"
              description="Turn all reminders on or off. Nothing is sent while this is off."
              checked={preferences.enabled}
              pending={isSaving("enabled")}
              onChange={() =>
                applyPreferences("enabled", { enabled: !preferences.enabled })
              }
            />
          </div>

          <div className="mt-2 rounded-xl border border-border bg-surface-muted/40 p-3.5">
            <p className="text-xs font-medium tracking-wider text-ink-muted uppercase">
              This device
            </p>

            {environment.supported === false ? (
              <p className="mt-1 text-[13px] text-ink-muted">
                This browser cannot receive push notifications. On iPhone or
                iPad, add OwnCycle to your Home Screen first, then open it from
                there.
              </p>
            ) : (
              <>
                {environment.supported &&
                  environment.isIos &&
                  !environment.isStandalone && (
                    <p className="mt-1 text-[13px] text-ink-muted">
                      On iPhone or iPad, notifications only work after you add
                      OwnCycle to your Home Screen (Share → Add to Home Screen)
                      and open it there.
                    </p>
                  )}
                <div className="mt-2">
                  {deviceCheckPending ? (
                    <button type="button" disabled className={BUTTON_PRIMARY}>
                      Checking this device…
                    </button>
                  ) : deviceState === "subscribed" ? (
                    <button
                      type="button"
                      onClick={disableOnThisDevice}
                      disabled={deviceBusy}
                      className={BUTTON_SECONDARY}
                    >
                      {deviceBusy ? "Turning off..." : "Turn off on this device"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={enableOnThisDevice}
                      disabled={deviceBusy || !initialSettings.pushConfigured}
                      className={BUTTON_PRIMARY}
                    >
                      {deviceBusy
                        ? "Turning on..."
                        : "Enable notifications on this device"}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {!preferences.enabled && (
            <p className="mt-3 text-sm text-ink-muted">
              Reminders are off. These choices apply when you turn them on.
            </p>
          )}

          <Disclosure
            label="Reminder timing and wording"
            className="mt-2 border-t border-border pt-1"
          >
            <div className="space-y-4">
              <div className="divide-y divide-border">
                <SwitchRow
                  label="Upcoming window alert"
                  description="A heads-up shortly before your estimated window."
                  checked={preferences.upcomingEnabled}
                  pending={isSaving("upcomingEnabled")}
                  onChange={() =>
                    applyPreferences("upcomingEnabled", {
                      upcomingEnabled: !preferences.upcomingEnabled,
                    })
                  }
                />

                <div className="py-3">
                  <label
                    htmlFor={leadSelectId}
                    className="block text-sm font-medium text-ink"
                  >
                    Lead time
                    {isSaving("upcomingLeadDays") && (
                      <span className="ml-2 font-normal text-ink-subtle">
                        Saving…
                      </span>
                    )}
                  </label>
                  <p className="mt-0.5 text-[13px] text-ink-muted">
                    How many days before the estimated window to send it.
                  </p>
                  <select
                    id={leadSelectId}
                    value={preferences.upcomingLeadDays}
                    disabled={isSaving("upcomingLeadDays")}
                    onChange={(event) =>
                      applyPreferences("upcomingLeadDays", {
                        upcomingLeadDays: Number(event.target.value),
                      })
                    }
                    className={INPUT_CLASSES}
                  >
                    <option value={1}>1 day before</option>
                    <option value={2}>2 days before</option>
                    <option value={3}>3 days before</option>
                  </select>
                </div>

                <SwitchRow
                  label="Late check-in nudge"
                  description="A quiet nudge if a few days pass after your estimated window with no new cycle logged."
                  checked={preferences.lateEnabled}
                  pending={isSaving("lateEnabled")}
                  onChange={() =>
                    applyPreferences("lateEnabled", {
                      lateEnabled: !preferences.lateEnabled,
                    })
                  }
                />
              </div>

              <div>
                <label
                  htmlFor={hourSelectId}
                  className="block text-sm font-medium text-ink"
                >
                  Preferred delivery time
                  {isSaving("preferredHourLocal") && (
                    <span className="ml-2 font-normal text-ink-subtle">
                      Saving…
                    </span>
                  )}
                </label>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  Sent at this hour in your saved timezone:{" "}
                  <span className="font-medium text-ink">
                    {preferences.timezone}
                  </span>
                  .
                </p>
                <select
                  id={hourSelectId}
                  value={preferences.preferredHourLocal}
                  disabled={isSaving("preferredHourLocal")}
                  onChange={(event) =>
                    applyPreferences("preferredHourLocal", {
                      preferredHourLocal: Number(event.target.value),
                    })
                  }
                  className={INPUT_CLASSES}
                >
                  <option value={8}>8:00 AM</option>
                  <option value={9}>9:00 AM</option>
                  <option value={12}>12:00 PM (default)</option>
                  <option value={18}>6:00 PM</option>
                  <option value={20}>8:00 PM</option>
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const timezone = environment.timezone;
                    if (!timezone) return;
                    applyPreferences("timezone", { timezone });
                  }}
                  disabled={
                    isSaving("timezone") ||
                    !environment.timezone ||
                    environment.timezone === preferences.timezone
                  }
                  className={`${BUTTON_SECONDARY} mt-2`}
                >
                  Use this device&apos;s timezone
                </button>
                {environment.timezone &&
                  environment.timezone !== preferences.timezone && (
                    <p className="mt-1 text-[13px] text-ink-subtle">
                      This device reports {environment.timezone}.
                    </p>
                  )}
              </div>

              <div className="rounded-xl border border-border bg-surface-muted/50 p-3.5">
                <SwitchRow
                  label="Descriptive lock-screen wording"
                  description="Off keeps a discreet message. On adds a short, date-free description."
                  checked={preferences.showReminderDetails}
                  pending={isSaving("showReminderDetails")}
                  onChange={() =>
                    applyPreferences("showReminderDetails", {
                      showReminderDetails: !preferences.showReminderDetails,
                    })
                  }
                />
                <div className="mt-2 rounded-lg border border-border bg-surface px-3 py-2">
                  <p className="text-[11px] font-medium tracking-wider text-ink-muted uppercase">
                    Lock-screen preview
                  </p>
                  <p className="mt-1 text-sm text-ink">
                    {preferences.showReminderDetails
                      ? `“${UPCOMING_DESCRIPTIVE_BODY}”`
                      : `“${DISCREET_REMINDER_BODY}”`}
                  </p>
                  {preferences.showReminderDetails && (
                    <p className="mt-1 text-[13px] text-ink-muted">
                      Late nudge: “{LATE_DESCRIPTIVE_BODY}”
                    </p>
                  )}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={sendTestNotification}
                  disabled={testPending || !initialSettings.pushConfigured}
                  className={BUTTON_SECONDARY}
                >
                  {testPending ? "Sending..." : "Send test notification"}
                </button>
              </div>
            </div>
          </Disclosure>

          <Disclosure
            label={`Devices with notifications (${devices.length})`}
            className="mt-2 border-t border-border pt-1"
          >
            {devices.length === 0 ? (
              <p className="text-[13px] text-ink-muted">
                No devices yet. Turn notifications on above on each device you
                want them on.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {devices.map((device) => (
                  <li
                    key={device.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">
                        {device.deviceLabel ?? "Notification device"}
                      </p>
                      <p className="mt-0.5 text-[13px] text-ink-muted">
                        Added{" "}
                        <time
                          dateTime={device.createdAt}
                          className="tabular-nums"
                        >
                          {formatUtcTime(device.createdAt)}
                        </time>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeDevice(device.id)}
                      disabled={removingId !== null}
                      aria-label={`Remove ${
                        device.deviceLabel ?? "notification device"
                      }`}
                      className={BUTTON_DESTRUCTIVE_SOFT}
                    >
                      {removingId === device.id ? "Removing..." : "Remove"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Disclosure>
        </>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
        >
          {error}
        </p>
      )}

      {notice && (
        <p
          role="status"
          className="mt-3 rounded-xl border border-shared-border bg-shared-soft px-3.5 py-2.5 text-sm text-shared"
        >
          {notice}
        </p>
      )}
    </Card>
  );
}
