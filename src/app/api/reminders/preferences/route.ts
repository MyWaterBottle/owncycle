import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/session";
import { updateReminderPreferencesSchema } from "@/features/reminders/reminder-schemas";
import {
  getReminderSettingsForUser,
  updateReminderPreferencesForUser,
} from "@/features/reminders/reminders";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function jsonResponse(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET(): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const settings = await getReminderSettingsForUser(
      authResult.session.user.id,
    );
    return jsonResponse(settings, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}

export async function PATCH(request: Request): Promise<NextResponse> {
  const authResult = await requireApiSession();
  if (!authResult.ok) {
    return authResult.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const parsed = updateReminderPreferencesSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid reminder preferences" }, 400);
  }

  try {
    const preferences = await updateReminderPreferencesForUser(
      authResult.session.user.id,
      parsed.data,
    );
    return jsonResponse({ preferences }, 200);
  } catch {
    return jsonResponse({ error: "Internal server error" }, 500);
  }
}
