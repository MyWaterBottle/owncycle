import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { POST as createInvite } from "@/app/api/invites/route";
import { DELETE as cancelInvite } from "@/app/api/invites/[id]/route";
import { POST as acceptInvite } from "@/app/api/invites/accept/route";
import {
  InviteLimitError,
  InviteNotFoundError,
  type CreatedInviteDto,
} from "@/features/sharing/invites";

const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INVITE_ID = "11111111-1111-4111-8111-111111111111";
const TOKEN_32 = "a".repeat(32);
const TOKEN_43 = "a".repeat(43);
const TOKEN_128 = "a".repeat(128);

const CREATED: CreatedInviteDto = {
  invite: {
    id: INVITE_ID,
    label: null,
    createdAt: "2026-12-12T10:00:00.000Z",
    expiresAt: "2026-12-14T10:00:00.000Z",
  },
  token: TOKEN_43,
  invitePath: `/invite/${TOKEN_43}`,
};

const CREATE_URL = "http://localhost/api/invites";
const ACCEPT_URL = "http://localhost/api/invites/accept";

function authorized(): unknown {
  return { ok: true, session: { user: { id: OWNER_ID } } };
}

function rawRequest(url: string, method: string, body: string): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body,
  });
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return rawRequest(url, method, JSON.stringify(body));
}

function context(id: string = INVITE_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  requireApiSessionMock.mockResolvedValue(authorized());
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
  serviceMocks.createInviteForUser.mockResolvedValue(CREATED);
  serviceMocks.cancelInviteForUser.mockResolvedValue(undefined);
  serviceMocks.acceptInviteAsPartner.mockResolvedValue({
    id: "44444444-4444-4444-8444-444444444444",
    ownerDisplayName: "Account owner",
    createdAt: "2026-12-12T11:00:00.000Z",
  });
});

describe("POST /api/invites: label normalization reaches the service", () => {
  it.each([
    ["three spaces", "   ", null],
    ["a tab and a newline", "\t\n", null],
    ["a non-breaking space", "\u00A0", null],
    ["an empty string", "", null],
    ["null", null, null],
    ["a zero-width space plus a bidi override", "\u200B\u202E", null],
    ["a soft hyphen", "\u00AD", null],
    ["a byte-order mark", "\uFEFF", null],
  ])("stores %s as a null label", async (_name, label, expected) => {
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(OWNER_ID, {
      label: expected,
    });
  });

  it("strips an invisible character out of an otherwise real label", async () => {
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "Al\u200Bex" }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(OWNER_ID, {
      label: "Alex",
    });
  });

  it("rejects an oversized invisible payload instead of laundering it into a blank label", async () => {
    // 41 zero-width characters exceed the 40 cap, so the length check runs on
    // the raw string and refuses the payload rather than storing null.
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "\u200B".repeat(41) }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid invite payload" });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("trims a padded label before storing it", async () => {
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "   Alex   " }),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(OWNER_ID, {
      label: "Alex",
    });
  });

  it("accepts a 40 character label and rejects 41", async () => {
    const okResponse = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "a".repeat(40) }),
    );
    expect(okResponse.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenLastCalledWith(
      OWNER_ID,
      { label: "a".repeat(40) },
    );

    serviceMocks.createInviteForUser.mockClear();
    const tooLong = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "a".repeat(41) }),
    );
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toEqual({ error: "Invalid invite payload" });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("rejects a 41 character label whose padding alone breaks the cap", async () => {
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: ` ${"a".repeat(40)}` }),
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("rejects an oversized label without reaching the service", async () => {
    const response = await createInvite(
      jsonRequest(CREATE_URL, "POST", { label: "a".repeat(100_000) }),
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra ownerId", { label: "Alex", ownerId: OTHER_ID }],
    ["an extra expiresAt", { label: "Alex", expiresAt: "2030-01-01T00:00:00Z" }],
    ["an extra acceptedAt", { acceptedAt: null }],
    ["a numeric label", { label: 42 }],
    ["an array label", { label: ["Alex"] }],
  ])("rejects %s", async (_name, body) => {
    const response = await createInvite(jsonRequest(CREATE_URL, "POST", body));

    expect(response.status).toBe(400);
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it.each([
    ["a JSON null", "null"],
    ["a JSON array", "[]"],
    ["a JSON string", '"Alex"'],
    ["a JSON number", "42"],
    ["a JSON boolean", "true"],
  ])("rejects %s body", async (_name, body) => {
    const response = await createInvite(rawRequest(CREATE_URL, "POST", body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid invite payload" });
    expect(serviceMocks.createInviteForUser).not.toHaveBeenCalled();
  });

  it("treats a whitespace-only body as a label-less create", async () => {
    const response = await createInvite(
      rawRequest(CREATE_URL, "POST", "  \n\t "),
    );

    expect(response.status).toBe(201);
    expect(serviceMocks.createInviteForUser).toHaveBeenCalledWith(OWNER_ID, {
      label: null,
    });
  });

  it("always answers with no-store", async () => {
    const created = await createInvite(rawRequest(CREATE_URL, "POST", "{}"));
    expect(created.headers.get("Cache-Control")).toBe("no-store");

    const invalid = await createInvite(
      rawRequest(CREATE_URL, "POST", "{oops"),
    );
    expect(invalid.headers.get("Cache-Control")).toBe("no-store");

    serviceMocks.createInviteForUser.mockRejectedValueOnce(
      new InviteLimitError(),
    );
    const limited = await createInvite(rawRequest(CREATE_URL, "POST", "{}"));
    expect(limited.status).toBe(409);
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
  });

  it("never echoes the raw token or a database message in an error", async () => {
    serviceMocks.createInviteForUser.mockRejectedValueOnce(
      new Error(`duplicate key for ${TOKEN_43}`),
    );

    const response = await createInvite(rawRequest(CREATE_URL, "POST", "{}"));
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain(TOKEN_43);
    expect(text).not.toContain("duplicate key");
  });
});

describe("DELETE /api/invites/[id]: authorization is taken from the session", () => {
  it("ignores an owner id smuggled through the query string or the body", async () => {
    const response = await cancelInvite(
      jsonRequest(
        `http://localhost/api/invites/${INVITE_ID}?ownerId=${OTHER_ID}`,
        "DELETE",
        { ownerId: OTHER_ID },
      ),
      context(),
    );

    expect(response.status).toBe(200);
    expect(serviceMocks.cancelInviteForUser).toHaveBeenCalledTimes(1);
    expect(serviceMocks.cancelInviteForUser).toHaveBeenCalledWith(
      OWNER_ID,
      INVITE_ID,
    );
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalledWith(
      OTHER_ID,
      INVITE_ID,
    );
  });

  it("normalizes an uppercase uuid to lowercase before cancelling", async () => {
    // Digit-only ids would hide the bug: this one must carry hex letters.
    const mixedCaseId = "11111111-1111-4111-8111-11111111111A";
    const upper = mixedCaseId.toUpperCase();
    expect(upper).toBe(mixedCaseId);

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${upper}`, { method: "DELETE" }),
      context(upper),
    );

    expect(response.status).toBe(200);
    // Ids are case-sensitive TEXT, so passing the raw uppercase value through
    // would turn a valid cancel into a 404.
    expect(serviceMocks.cancelInviteForUser).toHaveBeenCalledWith(
      OWNER_ID,
      mixedCaseId.toLowerCase(),
    );
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalledWith(
      OWNER_ID,
      upper,
    );
  });

  it.each([
    ["braced uuid", `{${INVITE_ID}}`],
    ["trailing space", `${INVITE_ID} `],
    ["sql injection attempt", "' OR 1=1 --"],
    ["path traversal", "../../admin"],
    ["empty", ""],
  ])("rejects a %s id with 400", async (_name, id) => {
    const response = await cancelInvite(
      new Request("http://localhost/api/invites/x", { method: "DELETE" }),
      context(id),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalled();
  });

  it("rejects a missing id", async () => {
    const response = await cancelInvite(
      new Request("http://localhost/api/invites/", { method: "DELETE" }),
      { params: Promise.resolve({ id: undefined as unknown as string }) },
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.cancelInviteForUser).not.toHaveBeenCalled();
  });

  it("maps any not-found invite to the same 404 body", async () => {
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
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invite not found" });
  });

  it("returns a generic 500 that does not echo database detail", async () => {
    serviceMocks.cancelInviteForUser.mockRejectedValueOnce(
      new Error("relation \"PartnerInvitation\" does not exist"),
    );

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${INVITE_ID}`, {
        method: "DELETE",
      }),
      context(),
    );
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain("PartnerInvitation");
  });
});

describe("POST /api/invites/accept: token boundaries and hygiene", () => {
  it("accepts tokens at both length boundaries", async () => {
    for (const token of [TOKEN_32, TOKEN_128]) {
      serviceMocks.acceptInviteAsPartner.mockClear();
      const response = await acceptInvite(
        jsonRequest(ACCEPT_URL, "POST", { token }),
      );
      expect(response.status).toBe(201);
      expect(serviceMocks.acceptInviteAsPartner).toHaveBeenCalledWith(
        OWNER_ID,
        token,
      );
    }
  });

  it.each([
    ["31 characters", "a".repeat(31)],
    ["129 characters", "a".repeat(129)],
    ["base64 padding", `${"a".repeat(42)}=`],
    ["an empty string", ""],
    ["a number", 43],
    ["an array", ["a".repeat(43)]],
    ["null", null],
  ])("rejects a token of %s", async (_name, token) => {
    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid invite token" });
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
  });

  it("rejects an extra partnerId key instead of trusting it", async () => {
    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", {
        token: TOKEN_43,
        partnerId: OTHER_ID,
      }),
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
  });

  it("rejects an oversized token without hashing it", async () => {
    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: "a".repeat(100_000) }),
    );

    expect(response.status).toBe(400);
    expect(serviceMocks.acceptInviteAsPartner).not.toHaveBeenCalled();
  });

  it("does not echo the submitted token in the rejection", async () => {
    const token = `${"a".repeat(42)}=`;
    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token }),
    );
    const text = await response.text();

    expect(response.status).toBe(400);
    expect(text).not.toContain(token);
  });

  it("returns a generic 500 without the raw failure", async () => {
    serviceMocks.acceptInviteAsPartner.mockRejectedValueOnce(
      new Error(`claim failed for ${TOKEN_43}`),
    );

    const response = await acceptInvite(
      jsonRequest(ACCEPT_URL, "POST", { token: TOKEN_43 }),
    );
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(text).not.toContain(TOKEN_43);
  });
});
