import { Skeleton, SkeletonText } from "@/components/ui/skeleton";

/**
 * First-load shell for a tab page: same title-then-cards rhythm the pages use,
 * so the real content lands in the space already reserved for it.
 */
export default function AppLoading() {
  return (
    <div aria-busy="true" className="space-y-6">
      <p className="sr-only">Loading</p>

      <div>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-2 h-4 w-64" />
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <Skeleton className="h-4 w-28" />
        <SkeletonText lines={3} className="mt-3" />
        <Skeleton className="mt-4 h-11 w-36" />
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <Skeleton className="h-4 w-32" />
        <SkeletonText lines={2} className="mt-3" />
      </div>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
        <Skeleton className="h-4 w-24" />
        <SkeletonText lines={2} className="mt-3" />
      </div>
    </div>
  );
}
