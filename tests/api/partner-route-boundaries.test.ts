import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

/**
 * Route-boundary probes for the Task 8 sharing API: response hygiene
 * (`no-store`), id normalization, and the rule that the caller identity always
 * comes from the session and never from the body, query string or headers.
 *
 * Authorization *decisions* (owner vs partner vs stranger) live in the service
 * layer and are proven against real Postgres in the integration suite; these
 * tests prove the routes cannot be talked out of the session identity.
 */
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

const partnerMocks = vi.hoisted(() => ({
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
      partnerMocks.updateSharingPreferencesForOwner,
    revokePartnerForOwner: partnerMocks.revokePartnerForOwner,
    getPartnerSummaryForViewer: partnerMocks.getPartnerSummaryForViewer,
    getPartnerDetailForViewer: partnerMocks.getPartnerDetailForViewer,
  };
});

const auditMocks = vi.hoisted(() => ({
  getAuditLogForOwner: vi.fn(),
}));

vi.mock("@/features/sharing/audit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sharing/audit")>();
  return { ...actual, getAuditLogForOwner: auditMocks.getAuditLogForOwner };
});

import {
  DELETE as revokePartner,
  PATCH as updatePreferences,
} from "@/app/api/partner/[relationshipId]/route";
import { GET as getPartnerSummary } from "@/app/api/partner/[relationshipId]/summary/route";
import { GET as getPartnerDetail } from "@/app/api/partner/[relationshipId]/detail/route";
import { GET as getAudit } from "@/app/api/audit/route";
import {
  PartnerAccessDeniedError,
  PartnerDetailDisabledError,
  PartnerRelationshipNotFoundError,
  type PartnerDetailDto,
  type PartnerSummaryDto,
} from "@/features/sharing/partner";
import type { SharingPreferencesDto } from "@/features/sharing/partner-schemas";

const SESSION_USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RELATIONSHIP_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_RELATIONSHIP_ID = "33333333-3333-4333-8333-333333333333";

const PREFERENCES: SharingPreferencesDto = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: false,
  shareDetailView: true,
  shareDetailDates: false,
  shareDetailFlow: true,
};

const SUMMARY: PartnerSummaryDto = {
  relationshipId: RELATIONSHIP_ID,
  ownerDisplayName: "Account owner",
  nothingShared: false,
  detailAvailable: true,
  heavyFlowHeadsUp: { status: "none_flagged" },
};

const DETAIL: PartnerDetailDto = {
  relationshipId: RELATIONSHIP_ID,
  ownerDisplayName: "Account owner",
  fields: { dates: false, flow: true },
  periods: [{ days: [{ flowLevel: "LIGHT" }] }],
};

function authorized(userId: string = SESSION_USER): unknown {
  return { ok: true, session: { user: { id: userId } } };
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

function context(relationshipId: string = RELATIONSHIP_ID) {
  return { params: Promise.resolve({ relationshipId }) };
}

function request(
  path: string,
  method: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = headers["content-type"] ?? "application/json";
    body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }
  return new Request(`http://localhost${path}`, { method, headers, body });
}

function expectNoStore(response: { headers: Headers }): void {
  expect(response.headers.get("Cache-Control")).toBe("no-store");
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
});

describe("PATCH /api/partner/[relationshipId] response hygiene", () => {
  it.each<[string, () => Promise<{ status: number; headers: Headers }>]>([
    [
      "401 unauthenticated",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(unauthorized());
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: { shareCycleTiming: true },
          }),
          context(),
        );
      },
    ],
    [
      "400 invalid id",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return updatePreferences(
          request("/api/partner/not-a-uuid", "PATCH", {
            body: { shareCycleTiming: true },
          }),
          context("not-a-uuid"),
        );
      },
    ],
    [
      "400 empty body",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH"),
          context(),
        );
      },
    ],
    [
      "400 malformed json",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: "{not json",
          }),
          context(),
        );
      },
    ],
    [
      "400 empty patch",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", { body: {} }),
          context(),
        );
      },
    ],
    [
      "400 unknown key",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: { ownerId: SESSION_USER },
          }),
          context(),
        );
      },
    ],
    [
      "404 not the caller's relationship",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        partnerMocks.updateSharingPreferencesForOwner.mockRejectedValueOnce(
          new PartnerRelationshipNotFoundError(),
        );
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: { shareCycleTiming: true },
          }),
          context(),
        );
      },
    ],
    [
      "500 unexpected failure",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        partnerMocks.updateSharingPreferencesForOwner.mockRejectedValueOnce(
          new Error("boom"),
        );
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: { shareCycleTiming: true },
          }),
          context(),
        );
      },
    ],
    [
      "200 success",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        partnerMocks.updateSharingPreferencesForOwner.mockResolvedValueOnce(
          PREFERENCES,
        );
        return updatePreferences(
          request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
            body: { shareCycleTiming: true },
          }),
          context(),
        );
      },
    ],
  ])("sends no-store on %s", async (label, run) => {
    const response = await run();
    expect(response.headers.get("Cache-Control"), label).toBe("no-store");
  });
});

describe("DELETE /api/partner/[relationshipId] response hygiene", () => {
  it.each<[string, number, () => Promise<{ status: number; headers: Headers }>]>(
    [
      [
        "401 unauthenticated",
        401,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(unauthorized());
          return revokePartner(
            request(`/api/partner/${RELATIONSHIP_ID}`, "DELETE"),
            context(),
          );
        },
      ],
      [
        "400 invalid id",
        400,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          return revokePartner(
            request("/api/partner/nope", "DELETE"),
            context("nope"),
          );
        },
      ],
      [
        "404 for a partner or stranger",
        404,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.revokePartnerForOwner.mockRejectedValueOnce(
            new PartnerRelationshipNotFoundError(),
          );
          return revokePartner(
            request(`/api/partner/${RELATIONSHIP_ID}`, "DELETE"),
            context(),
          );
        },
      ],
      [
        "500 unexpected failure",
        500,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.revokePartnerForOwner.mockRejectedValueOnce(
            new Error("boom"),
          );
          return revokePartner(
            request(`/api/partner/${RELATIONSHIP_ID}`, "DELETE"),
            context(),
          );
        },
      ],
      [
        "200 success",
        200,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.revokePartnerForOwner.mockResolvedValueOnce(undefined);
          return revokePartner(
            request(`/api/partner/${RELATIONSHIP_ID}`, "DELETE"),
            context(),
          );
        },
      ],
    ],
  )("sends no-store and the expected status for %s", async (_label, status, run) => {
    const response = await run();
    expect(response.status).toBe(status);
    expectNoStore(response);
  });

  it("ignores a request body entirely, even a malformed one", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.revokePartnerForOwner.mockResolvedValueOnce(undefined);

    const response = await revokePartner(
      request(`/api/partner/${RELATIONSHIP_ID}`, "DELETE", {
        body: "{not json",
      }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: true });
  });
});

describe("GET /api/partner/[relationshipId]/summary response hygiene", () => {
  it.each<[string, number, () => Promise<{ status: number; headers: Headers }>]>(
    [
      [
        "401 unauthenticated",
        401,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(unauthorized());
          return getPartnerSummary(
            request(`/api/partner/${RELATIONSHIP_ID}/summary`, "GET"),
            context(),
          );
        },
      ],
      [
        "400 invalid id",
        400,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          return getPartnerSummary(
            request("/api/partner/nope/summary", "GET"),
            context("nope"),
          );
        },
      ],
      [
        "403 access denied",
        403,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerSummaryForViewer.mockRejectedValueOnce(
            new PartnerAccessDeniedError(),
          );
          return getPartnerSummary(
            request(`/api/partner/${RELATIONSHIP_ID}/summary`, "GET"),
            context(),
          );
        },
      ],
      [
        "500 unexpected failure",
        500,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerSummaryForViewer.mockRejectedValueOnce(
            new Error("boom"),
          );
          return getPartnerSummary(
            request(`/api/partner/${RELATIONSHIP_ID}/summary`, "GET"),
            context(),
          );
        },
      ],
      [
        "200 success",
        200,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerSummaryForViewer.mockResolvedValueOnce(SUMMARY);
          return getPartnerSummary(
            request(`/api/partner/${RELATIONSHIP_ID}/summary`, "GET"),
            context(),
          );
        },
      ],
    ],
  )("sends no-store and the expected status for %s", async (_label, status, run) => {
    const response = await run();
    expect(response.status).toBe(status);
    expectNoStore(response);
  });

  it("does not echo the relationship id in a 403 body", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerSummaryForViewer.mockRejectedValueOnce(
      new PartnerAccessDeniedError(),
    );

    const body = await (
      await getPartnerSummary(
        request(`/api/partner/${RELATIONSHIP_ID}/summary`, "GET"),
        context(),
      )
    ).json();

    expect(JSON.stringify(body)).not.toContain(RELATIONSHIP_ID);
    expect(JSON.stringify(body)).not.toContain(SESSION_USER);
  });
});

describe("GET /api/partner/[relationshipId]/detail response hygiene", () => {
  it.each<[string, number, () => Promise<{ status: number; headers: Headers }>]>(
    [
      [
        "401 unauthenticated",
        401,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(unauthorized());
          return getPartnerDetail(
            request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
            context(),
          );
        },
      ],
      [
        "400 invalid id",
        400,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          return getPartnerDetail(
            request("/api/partner/nope/detail", "GET"),
            context("nope"),
          );
        },
      ],
      [
        "403 detail disabled",
        403,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
            new PartnerDetailDisabledError(),
          );
          return getPartnerDetail(
            request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
            context(),
          );
        },
      ],
      [
        "403 access denied",
        403,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
            new PartnerAccessDeniedError(),
          );
          return getPartnerDetail(
            request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
            context(),
          );
        },
      ],
      [
        "500 unexpected failure",
        500,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
            new Error("boom"),
          );
          return getPartnerDetail(
            request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
            context(),
          );
        },
      ],
      [
        "200 success",
        200,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          partnerMocks.getPartnerDetailForViewer.mockResolvedValueOnce(DETAIL);
          return getPartnerDetail(
            request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
            context(),
          );
        },
      ],
    ],
  )("sends no-store and the expected status for %s", async (_label, status, run) => {
    const response = await run();
    expect(response.status).toBe(status);
    expectNoStore(response);
  });

  it("uses one status for 'not linked' and 'detail off' so the route is not an oracle", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
      new PartnerAccessDeniedError(),
    );
    const denied = await getPartnerDetail(
      request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
      context(),
    );

    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerDetailForViewer.mockRejectedValueOnce(
      new PartnerDetailDisabledError(),
    );
    const disabled = await getPartnerDetail(
      request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
      context(),
    );

    expect(denied.status).toBe(403);
    expect(disabled.status).toBe(403);
    expect(JSON.stringify(await denied.json())).not.toContain(RELATIONSHIP_ID);
  });
  it("never ships a day number or offset when dates are not shared", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerDetailForViewer.mockResolvedValueOnce(DETAIL);

    const response = await getPartnerDetail(
      request(`/api/partner/${RELATIONSHIP_ID}/detail`, "GET"),
      context(),
    );
    const payload = JSON.stringify(await response.json());

    expect(response.status).toBe(200);
    expect(DETAIL.fields.dates).toBe(false);
    expect(payload).not.toContain("dayNumber");
    expect(payload).not.toContain('"date"');
    expect(payload).not.toContain('"startDate"');
  });
});

describe("GET /api/audit response hygiene", () => {
  it.each<[string, number, () => Promise<{ status: number; headers: Headers }>]>(
    [
      [
        "401 unauthenticated",
        401,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(unauthorized());
          return getAudit();
        },
      ],
      [
        "500 unexpected failure",
        500,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          auditMocks.getAuditLogForOwner.mockRejectedValueOnce(new Error("boom"));
          return getAudit();
        },
      ],
      [
        "200 success",
        200,
        async () => {
          requireApiSessionMock.mockResolvedValueOnce(authorized());
          auditMocks.getAuditLogForOwner.mockResolvedValueOnce({
            events: [],
            integrity: {
              valid: true,
              checkedCount: 0,
              brokenAtSequence: null,
              reason: null,
            },
            totalCount: 0,
          });
          return getAudit();
        },
      ],
    ],
  )("sends no-store and the expected status for %s", async (_label, status, run) => {
    const response = await run();
    expect(response.status).toBe(status);
    expectNoStore(response);
  });
});

describe("uppercase relationship id normalization across the four routes", () => {
  it("normalizes for PATCH", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.updateSharingPreferencesForOwner.mockResolvedValueOnce(
      PREFERENCES,
    );

    const response = await updatePreferences(
      request(`/api/partner/${RELATIONSHIP_ID.toUpperCase()}`, "PATCH", {
        body: { shareDetailFlow: true },
      }),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(partnerMocks.updateSharingPreferencesForOwner).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
      { shareDetailFlow: true },
    );
  });

  it("normalizes for DELETE", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.revokePartnerForOwner.mockResolvedValueOnce(undefined);

    const response = await revokePartner(
      request(`/api/partner/${RELATIONSHIP_ID.toUpperCase()}`, "DELETE"),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(partnerMocks.revokePartnerForOwner).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
  });

  it("normalizes for the summary route", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerSummaryForViewer.mockResolvedValueOnce(SUMMARY);

    const response = await getPartnerSummary(
      request(`/api/partner/${RELATIONSHIP_ID.toUpperCase()}/summary`, "GET"),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(partnerMocks.getPartnerSummaryForViewer).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
  });

  it("normalizes for the detail route", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerDetailForViewer.mockResolvedValueOnce(DETAIL);

    const response = await getPartnerDetail(
      request(`/api/partner/${RELATIONSHIP_ID.toUpperCase()}/detail`, "GET"),
      context(RELATIONSHIP_ID.toUpperCase()),
    );

    expect(response.status).toBe(200);
    expect(partnerMocks.getPartnerDetailForViewer).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
  });

  it.each<[string, () => Promise<number>]>([
    [
      "PATCH",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return (
          await updatePreferences(
            request("/api/partner/x", "PATCH", { body: { shareDetailView: true } }),
            context(` ${RELATIONSHIP_ID}`),
          )
        ).status;
      },
    ],
    [
      "DELETE",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return (
          await revokePartner(
            request("/api/partner/x", "DELETE"),
            context(`${RELATIONSHIP_ID} `),
          )
        ).status;
      },
    ],
    [
      "summary",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return (
          await getPartnerSummary(request("/api/partner/x/summary", "GET"), context(`\t${RELATIONSHIP_ID}`))
        ).status;
      },
    ],
    [
      "detail",
      async () => {
        requireApiSessionMock.mockResolvedValueOnce(authorized());
        return (
          await getPartnerDetail(rawDetailRequest(` ${RELATIONSHIP_ID}`), context(` ${RELATIONSHIP_ID}`))
        ).status;
      },
    ],
  ])("does not trim a padded id for %s", async (_label, run) => {
    expect(await run()).toBe(400);
    expect(partnerMocks.updateSharingPreferencesForOwner).not.toHaveBeenCalled();
    expect(partnerMocks.revokePartnerForOwner).not.toHaveBeenCalled();
    expect(partnerMocks.getPartnerSummaryForViewer).not.toHaveBeenCalled();
    expect(partnerMocks.getPartnerDetailForViewer).not.toHaveBeenCalled();
  });
});

function rawDetailRequest(id: string): Request {
  return new Request(`http://localhost/api/partner/${id}/detail`, {
    method: "GET",
  });
}

describe("caller identity comes only from the session", () => {
  it("ignores a spoofed query string on PATCH", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.updateSharingPreferencesForOwner.mockResolvedValueOnce(
      PREFERENCES,
    );

    const response = await updatePreferences(
      request(
        `/api/partner/${RELATIONSHIP_ID}?ownerId=${OTHER_RELATIONSHIP_ID}&userId=${OTHER_RELATIONSHIP_ID}`,
        "PATCH",
        {
          body: { shareCycleTiming: true },
          headers: {
            "x-user-id": OTHER_RELATIONSHIP_ID,
            "x-owner-id": OTHER_RELATIONSHIP_ID,
          },
        },
      ),
      context(),
    );

    expect(response.status).toBe(200);
    expect(partnerMocks.updateSharingPreferencesForOwner).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
      { shareCycleTiming: true },
    );
  });

  it("ignores spoofed headers on DELETE", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.revokePartnerForOwner.mockResolvedValueOnce(undefined);

    await revokePartner(
      request(`/api/partner/${RELATIONSHIP_ID}?ownerId=${OTHER_RELATIONSHIP_ID}`, "DELETE", {
        headers: { "x-user-id": OTHER_RELATIONSHIP_ID },
      }),
      context(),
    );

    expect(partnerMocks.revokePartnerForOwner).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
  });

  it("passes the session user, not the relationship owner, on the read routes", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerSummaryForViewer.mockResolvedValueOnce(SUMMARY);
    await getPartnerSummary(
      request(`/api/partner/${RELATIONSHIP_ID}/summary?ownerId=${OTHER_RELATIONSHIP_ID}`, "GET"),
      context(),
    );

    requireApiSessionMock.mockResolvedValueOnce(authorized());
    partnerMocks.getPartnerDetailForViewer.mockResolvedValueOnce(DETAIL);
    await getPartnerDetail(
      request(`/api/partner/${RELATIONSHIP_ID}/detail?ownerId=${OTHER_RELATIONSHIP_ID}`, "GET"),
      context(),
    );

    expect(partnerMocks.getPartnerSummaryForViewer).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
    expect(partnerMocks.getPartnerDetailForViewer).toHaveBeenCalledWith(
      SESSION_USER,
      RELATIONSHIP_ID,
    );
  });

  it("reads the audit chain of the caller only, once, with no inputs", async () => {
    auditMocks.getAuditLogForOwner.mockResolvedValueOnce({
      events: [],
      integrity: {
        valid: true,
        checkedCount: 0,
        brokenAtSequence: null,
        reason: null,
      },
      totalCount: 0,
    });
    requireApiSessionMock.mockResolvedValueOnce(authorized(OTHER_RELATIONSHIP_ID));

    const response = await getAudit();

    expect(response.status).toBe(200);
    expect(auditMocks.getAuditLogForOwner).toHaveBeenCalledTimes(1);
    expect(auditMocks.getAuditLogForOwner).toHaveBeenCalledWith(
      OTHER_RELATIONSHIP_ID,
    );
  });

  it("rejects a body that tries to name the owner or the row", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePreferences(
      request(`/api/partner/${RELATIONSHIP_ID}`, "PATCH", {
        body: {
          shareCycleTiming: true,
          ownerId: OTHER_RELATIONSHIP_ID,
          relationshipId: OTHER_RELATIONSHIP_ID,
        },
      }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(partnerMocks.updateSharingPreferencesForOwner).not.toHaveBeenCalled();
  });
});
