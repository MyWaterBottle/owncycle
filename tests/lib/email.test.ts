import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildExistingAccountNoticeEmail,
  buildVerificationEmail,
  sendExistingAccountNotice,
  sendVerificationEmail,
} from "@/lib/email";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("buildVerificationEmail", () => {
  it("escapes HTML characters in the recipient name and accepts https URLs", () => {
    const email = buildVerificationEmail({
      to: "demo@example.com",
      name: '<script>alert("xss")</script>',
      url: "https://cycle.example.com/api/auth/verify-email?token=abc",
    });

    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.subject).toBe("Verify your OwnCycle account");
    expect(email.text).toContain("setting up OwnCycle");
    expect(email.html).toContain(
      'href="https://cycle.example.com/api/auth/verify-email?token=abc"',
    );
  });

  it("rejects non-http(s) verification URLs", () => {
    expect(() =>
      buildVerificationEmail({
        to: "demo@example.com",
        name: "Demo",
        url: "javascript:alert(1)",
      }),
    ).toThrow("http or https");
  });
});

describe("sendVerificationEmail", () => {
  it("logs verification link in non-production when RESEND_API_KEY is unset", async () => {
    delete process.env.RESEND_API_KEY;
    vi.stubEnv("NODE_ENV", "development");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    await sendVerificationEmail({
      to: "demo@example.com",
      name: "Demo",
      url: "http://localhost:3000/api/auth/verify-email?token=dev-token",
    });

    expect(infoSpy).toHaveBeenCalledOnce();
    expect(infoSpy.mock.calls[0]?.[0]).toContain("dev-token");
  });

  it("fails closed in production when RESEND_API_KEY is missing (never logs token)", async () => {
    delete process.env.RESEND_API_KEY;
    vi.stubEnv("NODE_ENV", "production");
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});

    await expect(
      sendVerificationEmail({
        to: "demo@example.com",
        name: "Demo",
        url: "https://cycle.example.com/api/auth/verify-email?token=secret-token",
      }),
    ).rejects.toThrow("RESEND_API_KEY");

    expect(infoSpy).not.toHaveBeenCalled();
  });

  it("posts to Resend API when RESEND_API_KEY is set and redacts errors on non-2xx", async () => {
    process.env.RESEND_API_KEY = "re_test_secret_key";
    process.env.EMAIL_FROM = "OwnCycle <onboarding@resend.dev>";

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "msg_123" }), { status: 200 }),
    );

    await sendVerificationEmail(
      {
        to: "demo@example.com",
        name: "Demo",
        url: "https://cycle.example.com/api/auth/verify-email?token=abc",
      },
      fetchMock,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer re_test_secret_key",
        }),
      }),
    );

    const failFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("secret internal provider detail", { status: 403 }),
    );

    await expect(
      sendVerificationEmail(
        {
          to: "demo@example.com",
          name: "Demo",
          url: "https://cycle.example.com/api/auth/verify-email?token=abc",
        },
        failFetch,
      ),
    ).rejects.toThrow("Resend sandbox sender");

    process.env.EMAIL_FROM = "OwnCycle <noreply@example.com>";
    const failCustomDomainFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("secret internal provider detail", { status: 500 }),
    );

    await expect(
      sendVerificationEmail(
        {
          to: "demo@example.com",
          name: "Demo",
          url: "https://cycle.example.com/api/auth/verify-email?token=abc",
        },
        failCustomDomainFetch,
      ),
    ).rejects.toThrow("Verification email delivery failed (500)");
  });
});

describe("existing-account anti-enumeration notice", () => {
  it("escapes HTML in name and validates the login URL", () => {
    const email = buildExistingAccountNoticeEmail({
      to: "demo@example.com",
      name: "<b>Demo</b>",
      loginUrl: "https://cycle.example.com/login",
    });

    expect(email.html).toContain("&lt;b&gt;Demo&lt;/b&gt;");
    expect(email.html).toContain('href="https://cycle.example.com/login"');
    expect(email.text).toContain("already registered");
    expect(email.subject).toBe("Sign-up attempt on your OwnCycle account");
    expect(email.html).toContain("Log in to OwnCycle");

    expect(() =>
      buildExistingAccountNoticeEmail({
        to: "demo@example.com",
        name: "Demo",
        loginUrl: "javascript:alert(1)",
      }),
    ).toThrow("http or https");
  });

  it("delivers via Resend when RESEND_API_KEY is set", async () => {
    process.env.RESEND_API_KEY = "re_test_secret_key";
    process.env.EMAIL_FROM = "OwnCycle <onboarding@resend.dev>";

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "msg_456" }), { status: 200 }),
    );

    await sendExistingAccountNotice(
      {
        to: "demo@example.com",
        name: "Demo",
        loginUrl: "https://cycle.example.com/login",
      },
      fetchMock,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
