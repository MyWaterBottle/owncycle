import type { ReactNode } from "react";

export type BadgeTone = "private" | "shared" | "estimate" | "neutral";

const TONES: Record<BadgeTone, string> = {
  private: "border-private-border bg-private-soft text-private",
  shared: "border-shared-border bg-shared-soft text-shared",
  estimate: "border-border bg-surface-muted text-ink-muted",
  neutral: "border-border bg-surface text-ink-muted",
};

export interface BadgeProps {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}

/** The private tone always carries a lock, so the cue is never colour-only. */
function LockIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4.5" y="10.5" width="15" height="9.5" rx="2.5" />
      <path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" />
    </svg>
  );
}

export function Badge({ tone = "neutral", className, children }: BadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        TONES[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {tone === "private" && <LockIcon />}
      {children}
    </span>
  );
}
