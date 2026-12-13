import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { enforceRateLimit, RATE_LIMITS } from "@/lib/rate-limit";
import { relationshipIdParamSchema } from "@/features/sharing/partner-schemas";
import {
  getPartnerDetailForViewer,
  PartnerAccessDeniedError,
  PartnerDetailDisabledError,
} from "@/features/sharing/partner";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

interface RouteContext {
  // Next.js 16: route params are async.
  params: Promise<{ relationshipId: string }>;
}

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  // Partner reads append audit rows under an owner row lock; rate limit per viewer.
  const limit = await enforceRateLimit({
    ...RATE_LIMITS.PARTNER_READ,
    identifier: authResult.session.user.id,
  });
  if (!limit.ok) {
    return limit.response;
  }

  const { relationshipId } = await params;
  const parsedId = relationshipIdParamSchema.safeParse(relationshipId);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid relationship id" }, 400);
  }

  try {
    const detail = await getPartnerDetailForViewer(
      authResult.session.user.id,
      parsedId.data,
    );
    return jsonResponse({ detail }, 200);
  } catch (error) {
    if (error instanceof PartnerDetailDisabledError) {
      return jsonResponse({ error: "Detailed view is not available" }, 403);
    }
    if (error instanceof PartnerAccessDeniedError) {
      return jsonResponse({ error: "Access denied" }, 403);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
