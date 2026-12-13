const LINE_WIDTHS = ["w-full", "w-11/12", "w-4/5", "w-2/3"];

export interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-surface-muted motion-reduce:animate-none ${
        className ?? ""
      }`}
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  className?: string;
}

export function SkeletonText({ lines = 3, className }: SkeletonTextProps) {
  if (lines <= 0) return null;

  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton
          key={index}
          className={`${index === 0 ? "h-4" : "h-3"} ${
            LINE_WIDTHS[index % LINE_WIDTHS.length]
          }`}
        />
      ))}
    </div>
  );
}
