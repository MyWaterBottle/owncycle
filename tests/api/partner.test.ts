import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const rateLimitMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...actual,
    enforceRateLimit: rateLimitMocks.enforceRateLimit,
  };
});

const serviceMocks = vi.hoisted(() => ({
  updateSharingPreferencesForOwner: vi.fn(),
  revokePartnerForOwner: vi.fn(),
  getPartnerSummaryForViewer: vi.fn(),
  getPartnerDetailForViewer: vi.fn(),
}));

vi.mock("@/features/sharing/partner", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sharing/partner")>();
  return {
    ...actual,
    updateSharingPreferencesForOwner:
      serviceMocks.updateSharingPreferencesForOwner,
    revokePartnerForOwner: serviceMocks.revokePartnerForOwner,
    getPartnerSummaryForViewer: serviceMocks.getPartnerSummaryForViewer,
    getPartnerDetailForViewer: serviceMocks.getPartnerDetailForViewer,
  };
});

import {
  DELETE as revokePartner,
  PATCH as updatePreferences,
} from "@/app/api/partner/[relationshipId]/route";
import { GET as getPartnerSummary } from "@/app/api/partner/[relationshipId]/summary/route";
import { GET as getPartnerDetail } from "@/app/api/partner/[relationshipId]/detail/route";
import {
  PartnerAccessDeniedError,
  PartnerDetailDisabledError,
  PartnerRelationshipNotFoundError,
  type PartnerDetailDto,
  type PartnerSummaryDto,
} from "@/features/sharing/partner";
import type { SharingPreferencesDto } from "@/features/sharing/partner-schemas";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RELATIONSHIP_ID = "22222222-2222-4222-8222-222222222222";

const SAMPLE_PREFERENCES: SharingPreferencesDto = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: false,
  shareDetailView: true,
  shareDetailDates: true,
  shareDetailFlow: false,
};

const SAMPLE_SUMMARY: PartnerSummaryDto = {
  relationshipId: RELATIONSHIP_ID,
  ownerDisplayName: "Account owner",
  nothingShared: false,
  detailAvailable: true,
  cycleTiming: {
    inPeriod: true,
    estimate: {
      windowStartDate: "2026-12-20",
      windowEndDate: "2026-12-24",
      basedOnCycles: 4,
    },
  },
  heavyFlowHeadsUp: { status: "flagged" },
};

const SAMPLE_DETAIL: PartnerDetailDto = {
  relationshipId: RELATIONSHIP_ID,
  ownerDisplayName: "Account owner",
  fields: { dates: true, flow: false },
  periods: [{ startDate: "2026-12-01", endDate: "2026-12-05" }],
};

function authorized(): unknown {
  return { ok: true, session: { user: { id: USER_ID } } };
}

function unauthorized(): unknown {
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    ),
  };
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function context(relationshipId: string = RELATIONSHIP_ID) {
  return { params: Promise.resolve({ relationshipId }) };
}

function patchRequest(body: unknown): Request {
  return jsonRequest(
    `http://localhost/api/partner/${RELATIONSHIP_ID}`,
    "PATCH",
    body,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
});

describe("PATCH /api/partner/[relationshipId]", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await updatePreferences(
      patchRequest({ shareCycleTiming: true }),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(
      serviceMocks.updateSharingPreferencesForOwner,
    ).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid relationship id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePreferences(
      patchRequest({ shareCycleTiming: true }),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Invalid relationship id",
    });
    expect(
      serviceMocks.updateSharingPreferencesForOwner,
    ).not.toHaveBeenCalled();
  });

  it("returns 400 for an empty body", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePreferences(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}`, {
        method: "PATCH",
      }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid sharing preferences",
    });
  });

  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePreferences(
      patchRequest("{not json"),
      context(),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
  });

  it("returns 400 for an empty patch or an unknown key", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    expect((await updatePreferences(patchRequest({}), context())).status).toBe(
      400,
    );

    requireApiSessionMock.mockResolvedValueOnce(authorized());
    expect(
      (
        await updatePreferences(
          patchRequest({ shareEverything: true }),
          context(),
        )
      ).status,
    ).toBe(400);
    expect(
      serviceMocks.updateSharingPreferencesForOwner,
    ).not.toHaveBeenCalled();
  });

  it("normalizes an uppercase uuid before calling the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updateSharingPreferencesForOwner.mockResolvedValueOnce(
      SAMPLE_PREFERENCES,
    );

    const response = await updatePreferences(
      patchRequest({ shareCycleTiming: true }),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(
      serviceMocks.updateSharingPreferencesForOwner,
    ).toHaveBeenCalledWith(USER_ID, RELATIONSHIP_ID, {
      shareCycleTiming: true,
    });
  });

  it("returns 200 { preferences } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updateSharingPreferencesForOwner.mockResolvedValueOnce(
      SAMPLE_PREFERENCES,
    );

    const response = await updatePreferences(
      patchRequest({ shareDetailView: true, shareDetailDates: true }),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ preferences: SAMPLE_PREFERENCES });
  });

  it("returns 404 when the relationship is not the caller's", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updateSharingPreferencesForOwner.mockRejectedValueOnce(
      new PartnerRelationshipNotFoundError(),
    );

    const response = await updatePreferences(
      patchRequest({ shareCycleTiming: true }),
      context(),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Partner relationship not found",
    });
  });

  it("returns a generic 500 without echoing the raw error", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updateSharingPreferencesForOwner.mockRejectedValueOnce(
      new Error('relation "User" does not exist'),
    );

    const response = await updatePreferences(
      patchRequest({ shareCycleTiming: true }),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("relation");
  });
});

describe("DELETE /api/partner/[relationshipId]", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await revokePartner(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.revokePartnerForOwner).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await revokePartner(
      new Request("http://localhost/api/partner/not-a-uuid", {
        method: "DELETE",
      }),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid relationship id",
    });
  });

  it("returns 200 { revoked: true } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.revokePartnerForOwner.mockResolvedValueOnce(undefined);

    const response = await revokePartner(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ revoked: true });
    expect(serviceMocks.revokePartnerForOwner).toHaveBeenCalledWith(
      USER_ID,
      RELATIONSHIP_ID,
    );
  });

  it("returns 404 for another owner's or an already revoked relationship", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.revokePartnerForOwner.mockRejectedValueOnce(
      new PartnerRelationshipNotFoundError(),
    );

    const response = await revokePartner(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "Partner relationship not found",
    });
  });

  it("returns a generic 500 for unexpected failures", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.revokePartnerForOwner.mockRejectedValueOnce(
      new Error("Database operation failed."),
    );

    const response = await revokePartner(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});

describe("GET /api/partner/[relationshipId]/summary", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await getPartnerSummary(
      new Request(
        `http://localhost/api/partner/${RELATIONSHIP_ID}/summary`,
      ),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.getPartnerSummaryForViewer).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await getPartnerSummary(
      new Request("http://localhost/api/partner/nope/summary"),
      context("nope"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid relationship id",
    });
  });

  it("returns 200 { summary } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerSummaryForViewer.mockResolvedValueOnce(
      SAMPLE_SUMMARY,
    );

    const response = await getPartnerSummary(
      new Request(
        `http://localhost/api/partner/${RELATIONSHIP_ID}/summary`,
      ),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ summary: SAMPLE_SUMMARY });
    expect(serviceMocks.getPartnerSummaryForViewer).toHaveBeenCalledWith(
      USER_ID,
      RELATIONSHIP_ID,
    );
  });

  it("returns 403 for a stranger, unlinked or revoked partner", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerSummaryForViewer.mockRejectedValueOnce(
      new PartnerAccessDeniedError(),
    );

    const response = await getPartnerSummary(
      new Request(
        `http://localhost/api/partner/${RELATIONSHIP_ID}/summary`,
      ),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ error: "Access denied" });
    expect(JSON.stringify(body)).not.toContain(RELATIONSHIP_ID);
  });

  it("returns a generic 500 for unexpected failures", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerSummaryForViewer.mockRejectedValueOnce(
      new Error("connection string leaked"),
    );

    const response = await getPartnerSummary(
      new Request(
        `http://localhost/api/partner/${RELATIONSHIP_ID}/summary`,
      ),
      context(),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});

describe("GET /api/partner/[relationshipId]/detail", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.getPartnerDetailForViewer).not.toHaveBeenCalled();
  });

  it("returns 400 for an invalid id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await getPartnerDetail(
      new Request("http://localhost/api/partner/nope/detail"),
      context("nope"),
    );

    expect(response.status).toBe(400);
  });

  it("returns 200 { detail } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerDetailForViewer.mockResolvedValueOnce(SAMPLE_DETAIL);

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ detail: SAMPLE_DETAIL });
    expect(serviceMocks.getPartnerDetailForViewer).toHaveBeenCalledWith(
      USER_ID,
      RELATIONSHIP_ID,
    );
  });

  it("returns flow-only detail with no date and no day number", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    const flowOnly: PartnerDetailDto = {
      relationshipId: RELATIONSHIP_ID,
      ownerDisplayName: "Account owner",
      fields: { dates: false, flow: true },
      periods: [{ days: [{ flowLevel: "LIGHT" }, { flowLevel: "HEAVY" }] }],
    };
    serviceMocks.getPartnerDetailForViewer.mockResolvedValueOnce(flowOnly);

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );
    const payload = JSON.stringify(await response.json());

    expect(response.status).toBe(200);
    expect(payload).not.toContain("dayNumber");
    expect(payload).not.toContain('"date"');
  });

  it("returns 403 when the detailed view is switched off", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
      new PartnerDetailDisabledError(),
    );

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Detailed view is not available",
    });
  });

  it("returns 403 for a stranger or revoked partner", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
      new PartnerAccessDeniedError(),
    );

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Access denied" });
  });

  it("returns a generic 500 for unexpected failures", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
      new Error("Database operation failed."),
    );

    const response = await getPartnerDetail(
      new Request(`http://localhost/api/partner/${RELATIONSHIP_ID}/detail`),
      context(),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
