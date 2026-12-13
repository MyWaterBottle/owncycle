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
  getSharingOverviewForUser: vi.fn(),
  createInviteForUser: vi.fn(),
  cancelInviteForUser: vi.fn(),
  acceptInviteAsPartner: vi.fn(),
}));

vi.mock("@/features/sharing/invites", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/sharing/invites")>();
  return {
    ...actual,
    getSharingOverviewForUser: serviceMocks.getSharingOverviewForUser,
    createInviteForUser: serviceMocks.createInviteForUser,
    cancelInviteForUser: serviceMocks.cancelInviteForUser,
    acceptInviteAsPartner: serviceMocks.acceptInviteAsPartner,
  };
});

import { GET as getSharing, POST as createInvite } from "@/app/api/invites/route";
import { DELETE as cancelInvite } from "@/app/api/invites/[id]/route";
import { POST as acceptInvite } from "@/app/api/invites/accept/route";
import {
  InviteAlreadyLinkedError,
  InviteLimitError,
  InviteNotFoundError,
  InviteSelfAcceptError,
  InviteUnavailableError,
  type CreatedInviteDto,
  type SharingOverviewDto,
} from "@/features/sharing/invites";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INVITE_ID = "11111111-1111-4111-8111-111111111111";
const VALID_TOKEN = "a".repeat(43);

const SAMPLE_SHARING: SharingOverviewDto = {
  pendingInvites: [
    {
      id: INVITE_ID,
      label: "Alex",
      createdAt: "2026-12-12T10:00:00.000Z",
      expiresAt: "2026-12-14T10:00:00.000Z",
    },
  ],
  activePartners: [
    {
      id: "22222222-2222-4222-8222-222222222222",
      partnerName: "Sam",
      partnerEmailMasked: "s•••@example.com",
      createdAt: "2026-12-11T10:00:00.000Z",
      preferences: {
        shareCycleTiming: true,
        shareHeavyFlowHeadsUp: false,
        shareDetailView: false,
        shareDetailDates: false,
        shareDetailFlow: false,
      },
    },
  ],
  linkedOwners: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      ownerDisplayName: "Account owner",
      createdAt: "2026-12-10T10:00:00.000Z",
    },
  ],
};

const SAMPLE_CREATED: CreatedInviteDto = {
  invite: SAMPLE_SHARING.pendingInvites[0],
  token: VALID_TOKEN,
  invitePath: `/invite/${VALID_TOKEN}`,
};

const SAMPLE_RELATIONSHIP = {
  id: "44444444-4444-4444-8444-444444444444",
  ownerDisplayName: "Account owner",
  createdAt: "2026-12-12T11:00:00.000Z",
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
        headers: { "Cache-Control": "no-store", "Retry-After": "120" },
      },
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

function context(id: string = INVITE_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
});

describe("GET /api/invites", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await getSharing();

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.getSharingOverviewForUser).not.toHaveBeenCalled();
  });

  it("returns the sharing overview with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getSharingOverviewForUser.mockResolvedValueOnce(SAMPLE_SHARING);

    const response = await getSharing();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ sharing: SAMPLE_SHARING });
    // The DTO must never carry a raw address: only the masked form ships.
    expect(body.sharing.activePartners[0]).not.toHaveProperty("partnerEmail");
    expect(body.sharing.activePartners[0].partnerEmailMasked).toBe(
      "s•••@example.com",
    );
    expect(JSON.stringify(body)).not.toContain("sam@example.com");
    expect(serviceMocks.getSharingOverviewForUser).toHaveBeenCalledWith(
      USER_ID,
    );
  });

  it("returns a generic 500 when the service fails", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.getSharingOverviewForUser.mockRejectedValueOnce(
      new Error("connection string leaked"),
    );

    const response = await getSharing();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("connection string");
  });
});

describe("POST /api/invites", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", {}),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After before creating anything", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    rateLimitMocks.enforceRateLimit.mockResolvedValueOnce(rateLimited());

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", {}),
    );
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({
      error: "Too many requests. Please try again later.",
    });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 201 with the one-time link and no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createInviteForUser.mockResolvedValueOnce(SAMPLE_CREATED);

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", { label: "Alex" }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({
      invite: SAMPLE_CREATED.invite,
      token: VALID_TOKEN,
      invitePath: `/invite/${VALID_TOKEN}`,
    });
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(USER_ID, {
      label: "Alex",
    });
  });

  it("treats an empty body as a label-less create", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createInviteForUser.mockResolvedValueOnce(SAMPLE_CREATED);

    const response = await createInvite(
      new Request("http://localhost/api/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "",
      }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(USER_ID, {
      label: null,
    });
  });

  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", "{not json"),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid Zod input", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", {
        label: "a".repeat(41),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid invite payload" });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 409 when the owner reached a sharing limit", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createInviteForUser.mockRejectedValueOnce(new InviteLimitError());

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", {}),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(typeof body.error).toBe("string");
  });

  it("returns a generic 500 without echoing the raw error", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.createInviteForUser.mockRejectedValueOnce(
      new Error("duplicate key value violates unique constraint"),
    );

    const response = await createInvite(
      jsonRequest("http://localhost/api/invites", "POST", {}),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("unique constraint");
  });
});

describe("DELETE /api/invites/[id]", () => {
  it("returns 400 for an invalid id without calling the service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await cancelInvite(
      new Request("http://localhost/api/invites/not-a-uuid", {
        method: "DELETE",
      }),
      context("not-a-uuid"),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid invite id" });
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${INVITE_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalled();
  });

  it("returns 404 when the invite is not the caller's", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.cancelInviteForUser.mockRejectedValueOnce(
      new InviteNotFoundError(),
    );

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${INVITE_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Invite not found" });
  });

  it("returns 200 { cancelled: true } with no-store", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.cancelInviteForUser.mockResolvedValueOnce(undefined);

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${INVITE_ID}`, {
        method: "DELETE",
      }),
      context(),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ cancelled: true });
    expect(serviceMocks.cancelInviteForUser).toHaveBeenCalledWith(
      USER_ID,
      INVITE_ID,
    );
  });
});

describe("POST /api/invites/accept", () => {
  const ACCEPT_URL = "http://localhost/api/invites/accept";

  it("returns 401 when unauthenticated", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
  });

  it("returns 429 keyed by user and address when the accept limit is hit", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    rateLimitMocks.enforceRateLimit.mockResolvedValueOnce(rateLimited());

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
    expect(rateLimitMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "api:invites:accept",
        identifier: expect.stringContaining(USER_ID),
      }),
    );
  });

  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", "{not json"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
  });

  it("returns 400 for a token that fails the format check", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: "too-short" }),
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ error: "Invalid invite token" });
    expect(JSON.stringify(body)).not.toContain("too-short");
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
  });

  it("returns 201 with the accepted relationship", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockResolvedValueOnce(
      SAMPLE_RELATIONSHIP,
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ relationship: SAMPLE_RELATIONSHIP });
    expect(serviceMocks.acceptInviteAsPartner).toHaveBeenCalledWith(
      USER_ID,
      VALID_TOKEN,
    );
  });

  it("maps an unavailable invite to 400", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new InviteUnavailableError(),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "This invite link is no longer valid.",
    });
  });

  it("maps a self-accept to 400", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new InviteSelfAcceptError(),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "You cannot accept your own invite link.",
    });
  });

  it("maps an existing relationship to 409", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new InviteAlreadyLinkedError(),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "You are already linked with this account owner.",
    });
  });

  it("maps the owner's sharing limit to 409", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new InviteLimitError(),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "This owner has reached their sharing limit.",
    });
  });

  it("returns a generic 500 for unexpected failures", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new Error("Database operation failed."),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: VALID_TOKEN }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});
