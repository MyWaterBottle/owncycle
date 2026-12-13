import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email: string } },
}));

vi.mock("@/lib/session", () => ({
  getSession: () => Promise.resolve(state.session),
}));

// The page's own logic is under test; the client button is stubbed so the render
// does not need a Next router.
vi.mock("@/features/sharing/accept-invite-button", () => ({
  AcceptInviteButton: (props: { token: string }) =>
    createElement(
      "button",
      { "data-testid": "accept-invite", "data-token": props.token },
      "Accept invite",
    ),
}));

// A GET on the invite landing page must never reach the database: a link
// preview would otherwise reveal (or burn) a live single-use invite.
vi.mock("@/lib/db", () => ({
  db: new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`invite page touched the database (${String(property)})`);
      },
    },
  ),
}));

import InvitePage from "@/app/invite/[token]/page";

const TOKEN = "a".repeat(43);

async function render(
  token: string,
  search: Record<string, string | string[]> = {},
): Promise<string> {
  const element = await InvitePage({
    params: Promise.resolve({ token }),
    searchParams: Promise.resolve(search),
  });
  return renderToStaticMarkup(element as never);
}

function hrefs(html: string): string[] {
  return Array.from(html.matchAll(/href="([^"]*)"/g), (match) =>
    match[1].replace(/&#x27;|&amp;/g, ""),
  );
}

beforeEach(() => {
  state.session = null;
});

describe("invite landing page: malformed tokens", () => {
  it.each([
    ["too short", "abc"],
    ["empty", ""],
    ["too long", "a".repeat(129)],
    ["path traversal", "..%2f..%2fadmin"],
    ["url-unsafe characters", `${"a".repeat(42)}+`],
    ["whitespace", " "],
  ])("shows the invalid-link notice for a %s token", async (_name, token) => {
    const html = await render(token);
    expect(html).toContain("This invite link is not valid");
    expect(html).not.toContain('data-testid="accept-invite"');
  });

  it("does not offer a sign-in redirect for a malformed token", async () => {
    const html = await render("short");
    const targets = hrefs(html);
    // Only the home link; no /login or /signup target that could smuggle the
    // bogus token into `next`.
    expect(targets).toEqual(["/"]);
    expect(html).not.toContain("/login?next=");
    expect(html).not.toContain("/signup?next=");
  });

  it("renders the invalid notice even for a signed-in visitor", async () => {
    state.session = { user: { id: "u1", email: "viewer@example.com" } };
    const html = await render("short");
    expect(html).toContain("This invite link is not valid");
    expect(html).not.toContain("viewer@example.com");
  });
});

describe("invite landing page: well-formed tokens", () => {
  it("sends a signed-out visitor to login/signup with the invite as next", async () => {
    const html = await render(TOKEN);
    const targets = hrefs(html);
    expect(targets).toContain(`/login?next=%2Finvite%2F${TOKEN}`);
    expect(targets).toContain(`/signup?next=%2Finvite%2F${TOKEN}`);
    expect(html).not.toContain('data-testid="accept-invite"');
    expect(html).toContain("Nothing is shared with you until the owner turns a toggle on");
  });

  it("shows the accept button and the signed-in email", async () => {
    state.session = { user: { id: "u1", email: "viewer@example.com" } };
    const html = await render(TOKEN);
    expect(html).toContain('data-testid="accept-invite"');
    expect(html).toContain(`data-token="${TOKEN}"`);
    expect(html).toContain("viewer@example.com");
    expect(html).not.toContain("/login?next=");
  });

  it("states the privacy contract on every render", async () => {
    const html = await render(TOKEN);
    expect(html).toContain("Single-use invite");
    expect(html).toContain("Private cycle notes are encrypted and can never be shared");
  });

  it("renders identically whether or not a live invite exists (no DB call)", async () => {
    const first = await render(TOKEN);
    const second = await render(TOKEN);
    expect(first).toBe(second);
  });

  it("never emits an off-site href", async () => {
    state.session = null;
    const targets = hrefs(await render(TOKEN));
    for (const href of targets) {
      expect(href.startsWith("/")).toBe(true);
      expect(href.startsWith("//")).toBe(false);
      expect(href.startsWith("/\\")).toBe(false);
    }
  });
});

describe("invite landing page: ?error= copy", () => {
  it("maps known Better Auth error codes", async () => {
    expect(await render(TOKEN, { error: "access_denied" })).toContain(
      "Sign-in was cancelled",
    );
    expect(await render(TOKEN, { error: "email_not_verified" })).toContain(
      "Please verify your email address",
    );
    expect(await render(TOKEN, { error: "state_mismatch" })).toContain(
      "Your sign-in session expired",
    );
  });

  it("never echoes an unknown error code", async () => {
    const html = await render(TOKEN, { error: "<script>alert(1)</script>" });
    expect(html).toContain("Sign-in could not be completed");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("alert(1)");
  });

  it("uses the first value when the query repeats", async () => {
    const html = await render(TOKEN, {
      error: ["access_denied", "email_not_verified"],
    });
    expect(html).toContain("Sign-in was cancelled");
    expect(html).not.toContain("Please verify your email address");
  });

  it("renders no alert when there is no error", async () => {
    const html = await render(TOKEN);
    expect(html).not.toContain('role="alert"');
  });
});
