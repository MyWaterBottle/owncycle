"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

interface NavDestination {
  href: string;
  /** Short 1-word mobile label (DESIGN.md §3). */
  label: string;
  icon: ReactNode;
  /** Extra path prefixes that should light this tab up. */
  activePrefixes?: readonly string[];
  /** Owner has at least one cycle shared with them. */
  sharedIndicator?: boolean;
}

const ICON_CLASS = "h-5 w-5";

const HOME_ICON = (
  <svg
    className={ICON_CLASS}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M4 10.5 12 4l8 6.5" />
    <path d="M6 9.5V20h12V9.5" />
    <path d="M10 20v-5h4v5" />
  </svg>
);

const HISTORY_ICON = (
  <svg
    className={ICON_CLASS}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5z" />
    <path d="M8 2.5v3M16 2.5v3M4 9h16" />
    <path d="M8.5 13h2M13.5 13h2M8.5 16.5h2" />
  </svg>
);

const SHARING_ICON = (
  <svg
    className={ICON_CLASS}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M15.5 20v-1.5a3.5 3.5 0 0 0-3.5-3.5H7a3.5 3.5 0 0 0-3.5 3.5V20" />
    <circle cx="9.5" cy="8" r="3.25" />
    <path d="M16 5.2a3.25 3.25 0 0 1 0 6.1" />
    <path d="M20.5 20v-1.5a3.5 3.5 0 0 0-2.5-3.35" />
  </svg>
);

const ACCOUNT_ICON = (
  <svg
    className={ICON_CLASS}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="10" r="2.75" />
    <path d="M6.8 18.6a5.6 5.6 0 0 1 10.4 0" />
  </svg>
);

/** Tracking mode: 4 destinations. Viewer-only: 2, with no personal clutter. */
function buildDestinations(
  trackingEnabled: boolean,
  hasSharedWithMe: boolean,
): NavDestination[] {
  if (!trackingEnabled) {
    return [
      {
        href: "/sharing",
        label: "Shared",
        icon: SHARING_ICON,
        activePrefixes: ["/partner"],
        sharedIndicator: hasSharedWithMe,
      },
      { href: "/account", label: "Account", icon: ACCOUNT_ICON },
    ];
  }

  return [
    { href: "/dashboard", label: "Home", icon: HOME_ICON },
    { href: "/history", label: "History", icon: HISTORY_ICON },
    {
      href: "/sharing",
      label: "Sharing",
      icon: SHARING_ICON,
      // A partner view is reached from Sharing, so it keeps that tab active.
      activePrefixes: ["/partner"],
      sharedIndicator: hasSharedWithMe,
    },
    { href: "/account", label: "Account", icon: ACCOUNT_ICON },
  ];
}

/** True for the destination itself and anything nested under it. */
function isActiveRoute(
  pathname: string,
  href: string,
  activePrefixes: readonly string[] = [],
): boolean {
  const matches = (prefix: string): boolean =>
    pathname === prefix || pathname.startsWith(`${prefix}/`);
  return matches(href) || activePrefixes.some(matches);
}

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

interface AppNavProps {
  trackingEnabled: boolean;
  hasSharedWithMe: boolean;
}

/** Never colour-only: the dot ships with screen-reader text. */
function SharedIndicator() {
  return (
    <>
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-shared ring-2 ring-shared-soft"
      />
      <span className="sr-only">Cycles shared with you</span>
    </>
  );
}

export function AppNav({ trackingEnabled, hasSharedWithMe }: AppNavProps) {
  const pathname = usePathname() ?? "";
  const destinations = buildDestinations(trackingEnabled, hasSharedWithMe);
  const homeHref = trackingEnabled ? "/dashboard" : "/sharing";

  return (
    <>
      {/* Desktop: sticky top header (DESIGN.md §3) */}
      <header className="sticky top-0 z-30 hidden border-b border-border bg-surface/95 backdrop-blur md:block">
        <div className="mx-auto flex h-16 w-full max-w-2xl items-center justify-between px-6">
          <Link
            href={homeHref}
            className={`inline-flex min-h-11 items-center rounded-xl text-base font-semibold tracking-tight text-ink ${FOCUS_RING}`}
          >
            OwnCycle
          </Link>

          <nav aria-label="Primary">
            <ul className="flex items-center gap-1">
              {destinations.map((destination) => {
                const active = isActiveRoute(
                  pathname,
                  destination.href,
                  destination.activePrefixes,
                );
                return (
                  <li key={destination.href}>
                    <Link
                      href={destination.href}
                      aria-current={active ? "page" : undefined}
                      className={[
                        "inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm transition-colors motion-reduce:transition-none",
                        FOCUS_RING,
                        active
                          ? "bg-accent-soft font-semibold text-accent-ink"
                          : "font-medium text-ink-muted hover:bg-surface-muted hover:text-ink",
                      ].join(" ")}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full bg-accent"
                        />
                      )}
                      {destination.label}
                      {destination.sharedIndicator && <SharedIndicator />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </header>

      {/* Mobile: fixed bottom tab bar (DESIGN.md §3) */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="mx-auto flex w-full max-w-2xl items-stretch">
          {destinations.map((destination) => {
            const active = isActiveRoute(
              pathname,
              destination.href,
              destination.activePrefixes,
            );
            return (
              <li key={destination.href} className="flex-1">
                <Link
                  href={destination.href}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "relative flex min-h-[48px] flex-col items-center justify-center gap-1 px-1 py-2 text-[11px] transition-colors motion-reduce:transition-none",
                    FOCUS_RING,
                    active
                      ? "font-semibold text-accent-ink"
                      : "font-medium text-ink-subtle hover:text-ink",
                  ].join(" ")}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-accent"
                    />
                  )}
                  <span aria-hidden="true" className="block">
                    {destination.icon}
                  </span>
                  <span className="flex items-center gap-1">
                    {destination.label}
                    {destination.sharedIndicator && <SharedIndicator />}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
