import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import {
  relationshipIdParamSchema,
  updateSharingPreferencesSchema,
} from "@/features/sharing/partner-schemas";
import {
  PartnerRelationshipNotFoundError,
  revokePartnerForOwner,
  updateSharingPreferencesForOwner,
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

export async function PATCH(
  request: Request,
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

  const rawBody = await request.text();
  if (rawBody.trim().length === 0) {
    return jsonResponse({ error: "Invalid sharing preferences" }, 400);
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = updateSharingPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid sharing preferences" }, 400);
  }

  try {
    const preferences = await updateSharingPreferencesForOwner(
      authResult.session.user.id,
      parsedId.data,
      parsed.data,
    );
    return jsonResponse({ preferences }, 200);
  } catch (error) {
    if (error instanceof PartnerRelationshipNotFoundError) {
      return jsonResponse({ error: "Partner relationship not found" }, 404);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}

export async function DELETE(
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
    await revokePartnerForOwner(
      authResult.session.user.id,
      parsedId.data,
    );
    return jsonResponse({ revoked: true }, 200);
  } catch (error) {
    if (error instanceof PartnerRelationshipNotFoundError) {
      return jsonResponse({ error: "Partner relationship not found" }, 404);
    }
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
