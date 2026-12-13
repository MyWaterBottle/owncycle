import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireApiSessionMock = vi.fn();

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

const rateLimitMock = vi.hoisted(() => ({ enforceRateLimit: vi.fn() }));

vi.mock("@/lib/rate-limit", () => ({
  RATE_LIMITS: {
    ACCOUNT_DELETE: { scope: "api:account:delete", windowSeconds: 900, max: 5 },
  },
  enforceRateLimit: (...args: unknown[]) =>
    rateLimitMock.enforceRateLimit(...args),
}));

const loggerMock = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({ logger: loggerMock }));

const serviceMock = vi.hoisted(() => ({ deleteAccountForUser: vi.fn() }));

vi.mock("@/features/users/delete-account", () => {
  class AccountNotFoundError extends Error {
    constructor() {
      super("Account not found.");
      this.name = "AccountNotFoundError";
    }
  }
  class AccountReauthError extends Error {
    constructor(message: string) {
      super(message);
      this.name = "AccountReauthError";
    }
  }
  return {
    AccountNotFoundError,
    AccountReauthError,
    getAccountAuthProfile: vi.fn(),
    deleteAccountForUser: serviceMock.deleteAccountForUser,
  };
});

import { DELETE } from "@/app/api/account/route";
import {
  AccountNotFoundError,
  AccountReauthError,
} from "@/features/users/delete-account";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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

function deleteRequest(body: unknown): Request {
  return new Request("http://localhost/api/account", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMock.enforceRateLimit.mockResolvedValue({ ok: true });
});

describe("DELETE /api/account", () => {
  it("returns 401 with no-store and never touches the rate limiter or service", async () => {
    requireApiSessionMock.mockResolvedValueOnce(unauthorized());

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "correct-horse" }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(rateLimitMock.enforceRateLimit).not.toHaveBeenCalled();
    expect(serviceMock.deleteAccountForUser).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After before a password can be guessed", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    rateLimitMock.enforceRateLimit.mockResolvedValueOnce({
      ok: false,
      response: NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
          status: 429,
          headers: { "Cache-Control": "no-store", "Retry-After": "900" },
        },
      ),
    });

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "guess" }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Retry-After")).toBe("900");
    expect(rateLimitMock.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "api:account:delete",
        identifier: USER_ID,
      }),
    );
    expect(serviceMock.deleteAccountForUser).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await DELETE(deleteRequest("{not json"));

    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
    expect(serviceMock.deleteAccountForUser).not.toHaveBeenCalled();
  });

  it("returns 400 for a wrong confirmation phrase", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await DELETE(
      deleteRequest({ confirmation: "delete", password: "correct-horse" }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Invalid confirmation payload",
    });
    expect(serviceMock.deleteAccountForUser).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown key", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());

    const response = await DELETE(
      deleteRequest({
        confirmation: "DELETE",
        password: "correct-horse",
        userId: "smuggled-id",
      }),
    );

    expect(response.status).toBe(400);
    expect(serviceMock.deleteAccountForUser).not.toHaveBeenCalled();
  });

  it("returns 403 with the re-auth message for a wrong password", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMock.deleteAccountForUser.mockRejectedValueOnce(
      new AccountReauthError("Incorrect password."),
    );

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "wrong" }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Incorrect password." });
  });

  it("returns 403 for a mismatched OAuth email", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMock.deleteAccountForUser.mockRejectedValueOnce(
      new AccountReauthError("Email does not match your account."),
    );

    const response = await DELETE(
      deleteRequest({
        confirmation: "DELETE",
        email: "wrong@example.com",
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Email does not match your account.",
    });
    expect(serviceMock.deleteAccountForUser).toHaveBeenCalledWith({
      userId: USER_ID,
      confirmation: "DELETE",
      email: "wrong@example.com",
    });
  });

  it("returns 404 when the user row is already gone", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMock.deleteAccountForUser.mockRejectedValueOnce(
      new AccountNotFoundError(),
    );

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "correct-horse" }),
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Account not found" });
  });

  it("returns 200 { deleted: true } and clears both session cookies", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMock.deleteAccountForUser.mockResolvedValueOnce({
      deleted: true,
      notifiedOwnerCount: 1,
    });

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "correct-horse" }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ deleted: true });
    expect(serviceMock.deleteAccountForUser).toHaveBeenCalledWith({
      userId: USER_ID,
      confirmation: "DELETE",
      password: "correct-horse",
    });

    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("better-auth.session_token=;");
    expect(setCookie).toContain("__Secure-better-auth.session_token=;");
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(loggerMock.info).toHaveBeenCalledWith("account.deleted");
  });

  it("returns a generic 500 and logs no sensitive detail", async () => {
    requireApiSessionMock.mockResolvedValueOnce(authorized());
    serviceMock.deleteAccountForUser.mockRejectedValueOnce(
      new Error('relation "User" does not exist'),
    );

    const response = await DELETE(
      deleteRequest({ confirmation: "DELETE", password: "correct-horse" }),
    );
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("relation");
    expect(loggerMock.error).toHaveBeenCalledWith(
      "account.delete.failed",
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });
});
