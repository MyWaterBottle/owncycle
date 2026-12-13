import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { relationshipIdParamSchema } from "@/features/sharing/partner-schemas";
import {
  leavePartnerRelationshipForViewer,
  PartnerRelationshipNotFoundError,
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

export async function POST(
  _request: Request,
  { params }: RouteContext,
): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  const { relationshipId } = await params;
  const parsedId = relationshipIdParamSchema.safeParse(relationshipId);
  if (!parsedId.success) {
    return jsonResponse({ error: "Invalid relationship id" }, 400);
  }

  try {
    await leavePartnerRelationshipForViewer(
      authResult.session.user.id,
      parsedId.data,
    );
    return jsonResponse({ left: true }, 200);
  } catch (error) {
    if (error instanceof PartnerRelationshipNotFoundError) {
      return jsonResponse({ error: "Partner relationship not found" }, 404);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
