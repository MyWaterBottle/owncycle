import type { HTMLAttributes } from "react";

export type CardTone = "default" | "shared" | "private" | "muted";

const TONES: Record<CardTone, string> = {
  default: "border-border bg-surface",
  shared: "border-shared-border bg-shared-soft",
  private: "border-private-border bg-private-soft",
  muted: "border-border bg-surface-muted",
};

export interface CardProps extends HTMLAttributes<HTMLElement> {
  tone?: CardTone;
}

export function Card({
  tone = "default",
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <section
      className={[
        "rounded-2xl border p-4 sm:p-5",
        TONES[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {children}
    </section>
  );
}
