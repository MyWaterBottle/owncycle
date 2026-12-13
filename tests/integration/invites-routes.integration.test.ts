import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const session = vi.hoisted(() => ({
  current: null as null | { id: string; email: string },
}));

vi.mock("@/lib/session", () => ({
  requireApiSession: async () => {
    if (!session.current) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { error: "Unauthorized" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        ),
      };
    }
    return { ok: true as const, session: { user: session.current } };
  },
}));

import { db } from "@/lib/db";
import {
  GET as getSharing,
  POST as createInvite,
} from "@/app/api/invites/route";
import { DELETE as cancelInvite } from "@/app/api/invites/[id]/route";
import { POST as acceptInvite } from "@/app/api/invites/accept/route";
import { hashInviteToken, maskEmail } from "@/features/sharing/invites";
import { MAX_PENDING_INVITES_PER_OWNER } from "@/features/sharing/invite-schemas";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `invite-routes-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

function signInAs(user: { id: string; email: string } | null) {
  session.current = user;
}

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function createInviteViaApi(): Promise<{
  status: number;
  token: string;
  inviteId: string;
  cacheControl: string | null;
}> {
  const response = await createInvite(
    new Request("http://localhost/api/invites", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Route" }),
    }),
  );
  const body = (await response.json()) as {
    token: string;
    invite: { id: string };
  };
  return {
    status: response.status,
    token: body.token,
    inviteId: body.invite.id,
    cacheControl: response.headers.get("Cache-Control"),
  };
}

beforeEach(async () => {
  await db.user.deleteMany();
  signInAs(null);
});

afterAll(async () => {
  await db.$disconnect();
});

describe("invite routes reject anonymous callers before touching the database", () => {
  it.each([
    ["GET /api/invites", () => getSharing()],
    [
      "POST /api/invites",
      () =>
        createInvite(
          new Request("http://localhost/api/invites", {
            method: "POST",
            body: "{}",
          }),
        ),
    ],
    [
      "DELETE /api/invites/[id]",
      () =>
        cancelInvite(
          new Request("http://localhost/api/invites/x", { method: "DELETE" }),
          context("11111111-1111-4111-8111-111111111111"),
        ),
    ],
    [
      "POST /api/invites/accept",
      () =>
        acceptInvite(
          jsonRequest("http://localhost/api/invites/accept", "POST", {
            token: "a".repeat(43),
          }),
        ),
    ],
  ])("%s returns 401 with no-store", async (_name, call) => {
    const response = await call();
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("POST /api/invites", () => {
  it("returns the link once and stores only its hash", async () => {
    const owner = await createUser("Owner");
    signInAs({ id: owner.id, email: owner.email });

    const created = await createInviteViaApi();
    expect(created.status).toBe(201);
    expect(created.cacheControl).toBe("no-store");
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.inviteId },
    });
    expect(row.ownerId).toBe(owner.id);
    expect(row.tokenHash).toBe(hashInviteToken(created.token));
    expect(row.label).toBe("Route");
    const dump = JSON.stringify(await db.partnerInvitation.findMany());
    expect(dump).not.toContain(created.token);
  });

  it("stores an invisible-only label as null", async () => {
    const owner = await createUser("Owner");
    signInAs({ id: owner.id, email: owner.email });

    const response = await createInvite(
      new Request("http://localhost/api/invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "\u200B\u202E" }),
      }),
    );
    expect(response.status).toBe(201);

    const rows = await db.partnerInvitation.findMany({
      where: { ownerId: owner.id },
      select: { label: true },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBeNull();
  });

  it("returns 409 at the real pending cap", async () => {
    const owner = await createUser("Owner");
    signInAs({ id: owner.id, email: owner.email });

    for (let index = 0; index < MAX_PENDING_INVITES_PER_OWNER; index += 1) {
      expect((await createInviteViaApi()).status).toBe(201);
    }

    const response = await createInvite(
      new Request("http://localhost/api/invites", { method: "POST", body: "{}" }),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(String(body.error)).toContain("Sharing limit reached");
    expect(
      await db.partnerInvitation.count({ where: { ownerId: owner.id } }),
    ).toBe(MAX_PENDING_INVITES_PER_OWNER);
  });
});

describe("DELETE /api/invites/[id] authorization", () => {
  it("normalizes an uppercase uuid and cancels the real invite", async () => {
    const owner = await createUser("Owner");
    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();
    const upper = created.inviteId.toUpperCase();

    const response = await cancelInvite(
      new Request(`http://localhost/api/invites/${upper}`, { method: "DELETE" }),
      context(upper),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cancelled: true });

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.inviteId },
    });
    expect(row.revokedAt).not.toBeNull();
  });

  it("returns 404 to a different user and leaves the owner's invite intact", async () => {
    const owner = await createUser("Owner");
    const intruder = await createUser("Intruder");

    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();

    signInAs({ id: intruder.id, email: intruder.email });
    const forbidden = await cancelInvite(
      new Request(`http://localhost/api/invites/${created.inviteId}`, {
        method: "DELETE",
      }),
      context(created.inviteId),
    );

    expect(forbidden.status).toBe(404);
    expect(forbidden.headers.get("Cache-Control")).toBe("no-store");
    expect(await forbidden.json()).toEqual({ error: "Invite not found" });

    const untouched = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.inviteId },
    });
    expect(untouched.revokedAt).toBeNull();
    expect(untouched.acceptedAt).toBeNull();
    expect(untouched.ownerId).toBe(owner.id);

    // The owner still sees it, still cancels it, and a second cancel is a 404.
    signInAs({ id: owner.id, email: owner.email });
    const overview = await (await getSharing()).json();
    expect(overview.sharing.pendingInvites).toHaveLength(1);

    const cancelled = await cancelInvite(
      new Request(`http://localhost/api/invites/${created.inviteId}`, {
        method: "DELETE",
      }),
      context(created.inviteId),
    );
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toEqual({ cancelled: true });

    const again = await cancelInvite(
      new Request(`http://localhost/api/invites/${created.inviteId}`, {
        method: "DELETE",
      }),
      context(created.inviteId),
    );
    expect(again.status).toBe(404);
  });
});

describe("POST /api/invites/accept", () => {
  it("links the signed-in user once and refuses the second accept", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First");
    const second = await createUser("Second");

    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();

    signInAs({ id: first.id, email: first.email });
    const accepted = await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: created.token,
      }),
    );
    const acceptedBody = await accepted.json();
    expect(accepted.status).toBe(201);
    expect(accepted.headers.get("Cache-Control")).toBe("no-store");
    expect(acceptedBody.relationship.ownerDisplayName).toBe("Owner");

    signInAs({ id: second.id, email: second.email });
    const replay = await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: created.token,
      }),
    );
    expect(replay.status).toBe(400);
    expect(await replay.json()).toEqual({
      error: "This invite link is no longer valid.",
    });
    expect(
      await db.partnerRelationship.count({ where: { ownerId: owner.id } }),
    ).toBe(1);
  });

  it("refuses the owner accepting their own link", async () => {
    const owner = await createUser("Owner");
    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();

    const response = await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: created.token,
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "You cannot accept your own invite link.",
    });
    expect(
      await db.partnerRelationship.count({ where: { ownerId: owner.id } }),
    ).toBe(0);
  });

  it("rejects a malformed token without touching the database", async () => {
    const user = await createUser("User");
    signInAs({ id: user.id, email: user.email });

    const response = await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: "short",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid invite token" });
    expect(await db.partnerRelationship.count()).toBe(0);
  });
});

describe("GET /api/invites", () => {
  it("returns an empty overview for a brand new user", async () => {
    const user = await createUser("Lonely");
    signInAs({ id: user.id, email: user.email });

    const response = await getSharing();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.sharing).toEqual({
      pendingInvites: [],
      activePartners: [],
      linkedOwners: [],
    });
  });

  it("returns the owner a masked partner email and never the raw address", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();

    signInAs({ id: partner.id, email: partner.email });
    await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: created.token,
      }),
    );

    signInAs({ id: owner.id, email: owner.email });
    const response = await getSharing();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.sharing.activePartners).toHaveLength(1);
    expect(body.sharing.activePartners[0].partnerEmailMasked).toBe(
      maskEmail(partner.email),
    );

    const payload = JSON.stringify(body);
    expect(payload).not.toContain(partner.email);
    expect(payload).not.toContain('"partnerEmail"');
  });

  it("shows the partner the owner's display name but never their email", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    signInAs({ id: owner.id, email: owner.email });
    const created = await createInviteViaApi();

    signInAs({ id: partner.id, email: partner.email });
    await acceptInvite(
      jsonRequest("http://localhost/api/invites/accept", "POST", {
        token: created.token,
      }),
    );

    const body = await (await getSharing()).json();
    expect(body.sharing.linkedOwners).toHaveLength(1);
    expect(body.sharing.linkedOwners[0].ownerDisplayName).toBe("Owner");
    expect(JSON.stringify(body)).not.toContain(owner.email);
    expect(JSON.stringify(body)).not.toContain(created.token);
  });
});
