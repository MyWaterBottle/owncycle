import type { ReactNode } from "react";

export interface DisclosureProps {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}

export function Disclosure({
  label,
  hint,
  children,
  className,
}: DisclosureProps) {
  return (
    <details className={`group ${className ?? ""}`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          {label}
          {hint && <span className="font-normal text-ink-subtle"> · {hint}</span>}
        </span>
        <svg
          aria-hidden="true"
          focusable="false"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="pt-3">{children}</div>
    </details>
  );
}
