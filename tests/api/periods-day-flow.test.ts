import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const serviceMocks = vi.hoisted(() => ({
  listPeriodsForUser: vi.fn(),
  createPeriodForUser: vi.fn(),
  getPeriodForUser: vi.fn(),
  updatePeriodForUser: vi.fn(),
  setPeriodIncludeLongGapForUser: vi.fn(),
  upsertPeriodDayFlowForUser: vi.fn(),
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
    upsertPeriodDayFlowForUser: serviceMocks.upsertPeriodDayFlowForUser,
    deletePeriodForUser: serviceMocks.deletePeriodForUser,
  };
});

import { PATCH as updatePeriod } from "@/app/api/periods/[id]/route";
import {
  PeriodNotFoundError,
  PeriodValidationError,
} from "@/features/cycles/periods";
import type { PeriodSummaryDto } from "@/features/cycles/periods";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PERIOD_ID = "11111111-1111-4111-8111-111111111111";

const SAMPLE_SUMMARY: PeriodSummaryDto = {
  id: PERIOD_ID,
  startDate: "2026-12-01",
  endDate: null,
  days: [{ date: "2026-12-12", flowLevel: "MEDIUM" }],
  hasPrivateNote: true,
  includeLongGap: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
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

function jsonRequest(body: unknown): Request {
  return new Request(`http://localhost/api/periods/${PERIOD_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function context(id: string = PERIOD_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("PATCH /api/periods/[id] with dayFlow", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" } }),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.upsertPeriodDayFlowForUser).not.toHaveBeenCalled();
  });

  it("routes a single-day flow update through the summary path", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.upsertPeriodDayFlowForUser.mockResolvedValueOnce(
      SAMPLE_SUMMARY,
    );

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-12-12", flowLevel: "MEDIUM" } }),
      context(),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.period).toEqual(SAMPLE_SUMMARY);
    expect(body.period.hasPrivateNote).toBe(true);
    // Data minimisation: a flow tap must never return note plaintext.
    expect("privateNote" in body.period).toBe(false);
    expect(JSON.stringify(body)).not.toContain("privateNoteEncrypted");
    expect(serviceMocks.upsertPeriodDayFlowForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      { date: "2026-12-12", flowLevel: "MEDIUM" },
    );
    expect(serviceMocks.updatePeriodForUser).not.toHaveBeenCalled();
    expect(serviceMocks.setPeriodIncludeLongGapForUser).not.toHaveBeenCalled();
  });

  it("passes a null level through so the day can be cleared", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.upsertPeriodDayFlowForUser.mockResolvedValueOnce(
      SAMPLE_SUMMARY,
    );

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-12-12", flowLevel: null } }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(serviceMocks.upsertPeriodDayFlowForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      { date: "2026-12-12", flowLevel: null },
    );
  });

  it("rejects a dayFlow combined with other fields before touching the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePeriod(
      jsonRequest({
        dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
        privateNote: "Note",
      }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid period payload" });
    expect(serviceMocks.upsertPeriodDayFlowForUser).not.toHaveBeenCalled();
    expect(serviceMocks.updatePeriodForUser).not.toHaveBeenCalled();
  });

  it("rejects an invalid day date before touching the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-02-31", flowLevel: "LIGHT" } }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.upsertPeriodDayFlowForUser).not.toHaveBeenCalled();
  });

  it("returns 404 for a period the caller does not own", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.upsertPeriodDayFlowForUser.mockRejectedValueOnce(
      new PeriodNotFoundError(),
    );

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" } }),
      context(),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Period not found" });
  });

  it("returns 400 for a date outside the period", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.upsertPeriodDayFlowForUser.mockRejectedValueOnce(
      new PeriodValidationError(),
    );

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-11-01", flowLevel: "LIGHT" } }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid period payload" });
  });

  it("returns 400 for an invalid period id", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await updatePeriod(
      jsonRequest({ dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" } }),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid period id" });
    expect(serviceMocks.upsertPeriodDayFlowForUser).not.toHaveBeenCalled();
  });

  it("still uses the full update path when dayFlow is absent", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.updatePeriodForUser.mockResolvedValueOnce({
      ...SAMPLE_SUMMARY,
      privateNote: "Note",
    });

    const response = await updatePeriod(
      jsonRequest({ endDate: "2026-12-05" }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(serviceMocks.updatePeriodForUser).toHaveBeenCalledWith(
      USER_ID,
      PERIOD_ID,
      expect.objectContaining({ endDate: "2026-12-05" }),
    );
    expect(serviceMocks.upsertPeriodDayFlowForUser).not.toHaveBeenCalled();
  });
});
