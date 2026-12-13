import { notFound } from "next/navigation";
import { PartnerViewClient } from "@/features/sharing/partner-view-client";
import {
  getPartnerSummaryForViewer,
  PartnerAccessDeniedError,
} from "@/features/sharing/partner";
import { relationshipIdParamSchema } from "@/features/sharing/partner-schemas";
import { getUserTodayIso } from "@/features/cycles/user-today";
import { requireSession } from "@/lib/session";

export const dynamic = "force-dynamic";

interface PartnerViewPageProps {
  // Next.js 16: route params are async.
  params: Promise<{ relationshipId: string }>;
}

export default async function PartnerViewPage({
  params,
}: PartnerViewPageProps) {
  const session = await requireSession();
  const { relationshipId } = await params;
  const parsedId = relationshipIdParamSchema.safeParse(relationshipId);

  if (!parsedId.success) {
    notFound();
  }

  let summary: Awaited<ReturnType<typeof getPartnerSummaryForViewer>>;
  let todayIso: string;
  try {
    [summary, todayIso] = await Promise.all([
      getPartnerSummaryForViewer(session.user.id, parsedId.data),
      getUserTodayIso(session.user.id),
    ]);
  } catch (error) {
    // A real 404 (not a 200 card) so the response never confirms the owner exists.
    if (error instanceof PartnerAccessDeniedError) {
      notFound();
    }
    throw error;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Partner view
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          A read-only view of what someone chose to share with you.
        </p>
      </div>

      <PartnerViewClient summary={summary} serverTodayIso={todayIso} />
    </div>
  );
}
