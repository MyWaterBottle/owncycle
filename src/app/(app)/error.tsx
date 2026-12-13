"use client";

interface AppErrorProps {
  // Next 16 injects `retry` (re-fetch and re-render); `reset` alone would only
  // re-render the same failed tree. See dist/docs/.../file-conventions/error.md.
  retry: () => void;
}

export default function AppError({ retry }: AppErrorProps) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-danger-border bg-surface p-4 sm:p-5"
    >
      <h1 className="text-2xl font-semibold tracking-tight text-ink">
        This page could not load.
      </h1>
      <p className="mt-2 text-sm text-ink-muted">Try again in a moment.</p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-3 inline-flex min-h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition hover:bg-surface-muted motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Retry
      </button>
    </div>
  );
}
