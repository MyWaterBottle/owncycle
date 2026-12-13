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
  listPeriodsForUser: vi.fn(),
  createPeriodForUser: vi.fn(),
  getPeriodForUser: vi.fn(),
  updatePeriodForUser: vi.fn(),
  setPeriodIncludeLongGapForUser: vi.fn(),
  deletePeriodForUser: vi.fn(),
}));

vi.mock("@/features/cycles/periods", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/cycles/periods")>();
  return {
    ...actual,
    listPeriodsForUser: serviceMocks.listPeriodsForUser,
    createPeriodForUser: serviceMocks.createPeriodForUser,
    getPeriodForUser: serviceMocks.getPeriodForUser,
    updatePeriodForUser: serviceMocks.updatePeriodForUser,
    setPeriodIncludeLongGapForUser: serviceMocks.setPeriodIncludeLongGapForUser,
    deletePeriodForUser: serviceMocks.deletePeriodForUser,
  };
});

import {
  GET as listPeriods,
  POST as createPeriod,
} from "@/app/api/periods/route";
import {
  DELETE as deletePeriod,
  GET as getPeriod,
  PATCH as updatePeriod,
} from "@/app/api/periods/[id]/route";
import {
  PeriodNotFoundError,
  PeriodOverlapError,
  PeriodValidationError,
} from "@/features/cycles/periods";
import type {
  PeriodDto,
  PeriodSummaryDto,
} from "@/features/cycles/periods";
import { EncryptionConfigError } from "@/lib/encryption";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PERIOD_ID = "11111111-1111-4111-8111-111111111111";

const SAMPLE_PERIOD: PeriodDto = {
  id: PERIOD_ID,
  startDate: "2026-11-01",
  endDate: "2026-11-05",
  days: [{ date: "2026-11-01", flowLevel: "MEDIUM" }],
  privateNote: "Feeling okay",
  includeLongGap: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

const SAMPLE_SUMMARY: PeriodSummaryDto = {
  id: PERIOD_ID,
  startDate: "2026-11-01",
  endDate: "2026-11-05",
  days: [{ date: "2026-11-01", flowLevel: "MEDIUM" }],
  hasPrivateNote: true,
  includeLongGap: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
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

function rateLimited(): unknown {
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": "60" },
      },
    ),
  };
}

function jsonRequest(method: string, body: unknown): Request {
  return new Request("http://localhost/api/periods", {
    method,
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function context(id: string = PERIOD_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
});

describe("GET /api/periods", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await listPeriods();

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.listPeriodsForUser).not.toHaveBeenCalled();
  });

  it("returns the owner's periods as summaries with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.listPeriodsForUser.mockResolvedValueOnce([SAMPLE_SUMMARY]);

    const response = await listPeriods();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ periods: [SAMPLE_SUMMARY] });
    expect(serviceMocks.listPeriodsForUser).toHaveBeenCalledWith(USER_ID);
    expect(body.periods[0].hasPrivateNote).toBe(true);
    // The list path must never carry note plaintext or ciphertext.
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("privateNote");
    expect(serialized).not.toContain("Feeling okay");
    expect(serialized).not.toContain("privateNoteEncrypted");
  });

  it("returns a generic 500 when the service fails", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.listPeriodsForUser.mockRejectedValueOnce(
      new Error("connection string leaked"),
    );

    const response = await listPeriods();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("connection string");
  });
});

describe("POST /api/periods", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01" }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After before writing a period", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    rateLimitMocks.enforceRateLimit.mockResolvedValueOnce(rateLimited());

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01" }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Too many requests. Please try again later.",
    });
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
    expect(rateLimitMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "api:periods:create",
        identifier: USER_ID,
      }),
    );
  });

  it("returns 400 for malformed JSON with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createPeriod(jsonRequest("POST", "{not json"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid Zod input", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-02-31" }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid period payload" });
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
  });

  it("returns 409 when the period overlaps", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockRejectedValueOnce(
      new PeriodOverlapError(),
    );

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01" }),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "Period overlaps an existing period",
    });
  });

  it("returns 400 when the service rejects the data", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockRejectedValueOnce(
      new PeriodValidationError(),
    );

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid period payload",
    });
  });

  it("returns a generic 500 with no-store when encryption is misconfigured", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockRejectedValueOnce(
      new EncryptionConfigError(),
    );

    const response = await createPeriod(
      jsonRequest("POST", {
        startDate: "2026-11-01",
        privateNote: "Some private text",
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ error: "Internal server error" });
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("Encryption");
    expect(serialized).not.toContain("Some private text");
  });

  it("returns 201 with the created period and no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockResolvedValueOnce(SAMPLE_PERIOD);

    const response = await createPeriod(
      jsonRequest("POST", {
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        privateNote: "Feeling okay",
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ period: SAMPLE_PERIOD });
    expect(JSON.stringify(body)).not.toContain("privateNoteEncrypted");
    expect(serviceMocks.createPeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ startDate: "2026-11-01" }),
    );
  });

  it("passes includeLongGap through to the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockResolvedValueOnce(SAMPLE_PERIOD);

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01", includeLongGap: true }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createPeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ includeLongGap: true }),
    );
  });

  it("rejects a non-boolean includeLongGap", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createPeriod(
      jsonRequest("POST", { startDate: "2026-11-01", includeLongGap: "yes" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid period payload" });
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
  });

  it("passes every flow state through validation, NO_FLOW and null included", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createPeriodForUser.mockResolvedValueOnce(SAMPLE_PERIOD);

    const response = await createPeriod(
      jsonRequest("POST", {
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        days: [
          { date: "2026-11-01", flowLevel: null },
          { date: "2026-11-02", flowLevel: "NO_FLOW" },
          { date: "2026-11-03", flowLevel: "LIGHT" },
          { date: "2026-11-04", flowLevel: "MEDIUM" },
          { date: "2026-11-05", flowLevel: "HEAVY" },
        ],
      }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createPeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({
        days: [
          { date: "2026-11-01", flowLevel: null },
          { date: "2026-11-02", flowLevel: "NO_FLOW" },
          { date: "2026-11-03", flowLevel: "LIGHT" },
          { date: "2026-11-04", flowLevel: "MEDIUM" },
          { date: "2026-11-05", flowLevel: "HEAVY" },
        ],
      }),
    );
  });

  it("returns 400 for a flow level outside the five states", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createPeriod(
      jsonRequest("POST", {
        startDate: "2026-11-01",
        days: [{ date: "2026-11-01", flowLevel: "NONE" }],
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid period payload" });
    expect(serviceMocks.createPeriodForUser).not.toHaveBeenCalled();
  });
});

describe("GET /api/periods/[id]", () => {
  it("returns 400 for an invalid UUID without calling the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await getPeriod(
      new Request(`http://localhost/api/periods/not-a-uuid`),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid period id" });
    expect(serviceMocks.getPeriodForUser).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await getPeriod(
      new Request(`http://localhost/api/periods/${PERIOD_ID}`),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 404 when the period is not owned by the caller", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPeriodForUser.mockRejectedValueOnce(
      new PeriodNotFoundError(),
    );

    const response = await getPeriod(
      new Request(`http://localhost/api/periods/${PERIOD_ID}`),
      context(),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Period not found" });
  });

  it("returns 200 with the period and no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getPeriodForUser.mockResolvedValueOnce(SAMPLE_PERIOD);

    const response = await getPeriod(
      new Request(`http://localhost/api/periods/${PERIOD_ID}`),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ period: SAMPLE_PERIOD });
    expect(serviceMocks.getPeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
    );
  });
});

describe("PATCH /api/periods/[id]", () => {
  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePeriod(
      jsonRequest("PATCH", "{not json"),
      context(),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
  });

  it("returns 400 when no update fields are provided", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePeriod(jsonRequest("PATCH", {}), context());

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid period payload",
    });
  });

  it("returns 200 with the updated period and no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updatePeriodForUser.mockResolvedValueOnce(SAMPLE_PERIOD);

    const response = await updatePeriod(
      jsonRequest("PATCH", { startDate: "2026-11-02" }),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ period: SAMPLE_PERIOD });
    expect(JSON.stringify(body)).not.toContain("privateNoteEncrypted");
    expect(serviceMocks.updatePeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      expect.objectContaining({ startDate: "2026-11-02" }),
    );
  });

  it("routes a boolean-only includeLongGap PATCH through the summary path", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.setPeriodIncludeLongGapForUser.mockResolvedValueOnce({
      ...SAMPLE_SUMMARY,
      includeLongGap: true,
    });

    const response = await updatePeriod(
      jsonRequest("PATCH", { includeLongGap: true }),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.period.includeLongGap).toBe(true);
    expect(body.period.hasPrivateNote).toBe(true);
    // Data minimisation: the owner sent a flag, so no note plaintext comes back.
    expect("privateNote" in body.period).toBe(false);
    expect(JSON.stringify(body)).not.toContain("Feeling okay");
    expect(serviceMocks.setPeriodIncludeLongGapForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      true,
    );
    expect(serviceMocks.updatePeriodForUser).not.toHaveBeenCalled();
  });

  it("still uses the full update when includeLongGap comes with other fields", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updatePeriodForUser.mockResolvedValueOnce({
      ...SAMPLE_PERIOD,
      includeLongGap: true,
    });

    const response = await updatePeriod(
      jsonRequest("PATCH", {
        includeLongGap: true,
        startDate: "2026-11-02",
      }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(serviceMocks.updatePeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      expect.objectContaining({
        includeLongGap: true,
        startDate: "2026-11-02",
      }),
    );
    expect(serviceMocks.setPeriodIncludeLongGapForUser).not.toHaveBeenCalled();
  });

  it("maps not-found and overlap errors", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updatePeriodForUser.mockRejectedValueOnce(
      new PeriodNotFoundError(),
    );

    const missing = await updatePeriod(
      jsonRequest("PATCH", { startDate: "2026-11-02" }),
      context(),
    );
    expect(missing.status).toBe(404);

    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updatePeriodForUser.mockRejectedValueOnce(
      new PeriodOverlapError(),
    );

    const overlap = await updatePeriod(
      jsonRequest("PATCH", { startDate: "2026-11-02" }),
      context(),
    );
    expect(overlap.status).toBe(409);
  });
});

describe("DELETE /api/periods/[id]", () => {
  it("returns 400 for an invalid UUID", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await deletePeriod(
      new Request("http://localhost/api/periods/not-a-uuid", {
        method: "DELETE",
      }),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid period id" });
    expect(serviceMocks.deletePeriodForUser).not.toHaveBeenCalled();
  });

  it("returns 404 when the period is not found", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.deletePeriodForUser.mockRejectedValueOnce(
      new PeriodNotFoundError(),
    );

    const response = await deletePeriod(
      new Request(`http://localhost/api/periods/${PERIOD_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 200 { deleted: true } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.deletePeriodForUser.mockResolvedValueOnce(undefined);

    const response = await deletePeriod(
      new Request(`http://localhost/api/periods/${PERIOD_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ deleted: true });
    expect(serviceMocks.deletePeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
    );
  });
});
