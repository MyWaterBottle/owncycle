"use client";

import { useId } from "react";

export type SwitchRowTone = "accent" | "shared";

const ON_TRACK: Record<SwitchRowTone, string> = {
  accent: "border-accent bg-accent",
  shared: "border-shared bg-shared",
};

export interface SwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  pending?: boolean;
  disabled?: boolean;
  tone?: SwitchRowTone;
  onChange: () => void;
}

export function SwitchRow({
  label,
  description,
  checked,
  pending = false,
  disabled = false,
  tone = "accent",
  onChange,
}: SwitchRowProps) {
  const labelId = useId();
  const descriptionId = useId();

  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">
          <span id={labelId}>{label}</span>
          {pending && (
            <span className="ml-2 font-normal text-ink-subtle">Saving…</span>
          )}
        </p>
        <p id={descriptionId} className="mt-0.5 text-[13px] text-ink-muted">
          {description}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        aria-busy={pending || undefined}
        disabled={disabled || pending}
        onClick={onChange}
        className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span
          className={`flex h-6 w-11 items-center rounded-full border transition-colors motion-reduce:transition-none ${
            checked ? ON_TRACK[tone] : "border-border-strong bg-surface-muted"
          }`}
        >
          <span
            className={`h-5 w-5 rounded-full bg-white shadow-xs transition-transform motion-reduce:transition-none ${
              checked ? "translate-x-[22px]" : "translate-x-0.5"
            }`}
          />
        </span>
      </button>
    </div>
  );
}
