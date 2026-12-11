import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { redeemLoginToken, sendLoginLink } from "@/lib/auth";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

describe("deleted users", () => {
  afterEach(() => vi.restoreAllMocks());

  it("get no sign-in link", async () => {
    db.insert("users", { email: "gone@example.org", deletedAt: "2026-01-01 00:00:00" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await sendLoginLink("gone@example.org");
    expect(log).not.toHaveBeenCalled();
  });

  it("can't redeem a link sent before they were deleted", async () => {
    const user = db.insert("users", { email: "later-gone@example.org" });
    db.insert("login_tokens", { tokenHash: hash("old-token"), userId: user.id, expiresAt: "2999-01-01 00:00:00" });
    db.update("users", user.id, { deletedAt: "2026-01-01 00:00:00" });
    expect(await redeemLoginToken("old-token")).toBe(false);
  });
});

describe("deleting a user", () => {
  const admin = () => db.insert("users", { email: `admin-${Math.random()}@example.org`, role: "admin" }).id;

  it("removes someone with no history for good, keeping their sign-up in the log", async () => {
    const { deleteUser } = await import("@/lib/users");
    const user = db.insert("users", { email: "never-did-anything@example.org" });
    // Signing yourself up (no longer possible) logged a change under the new user's own id.
    db.insert("changes", { userId: user.id, entityType: "user", entityId: user.id, action: "create" });
    expect(deleteUser(user.id, admin())).toBe("hard");
    expect(db.find("users", user.id)).toBeUndefined();
    const log = db.list("changes").filter((c) => c.entityId === user.id).filter((c) => c.entityType === "user");
    expect(log.map((c) => c.action)).toEqual(["create", "delete"]);
  });

  it("soft deletes someone who changed something", async () => {
    const { deleteUser } = await import("@/lib/users");
    const user = db.insert("users", { email: "made-a-change@example.org" });
    db.insert("changes", { userId: user.id, entityType: "meeting", entityId: 1, action: "update" });
    expect(deleteUser(user.id, admin())).toBe("soft");
    expect(db.find("users", user.id)?.deletedAt).toBeTruthy();
  });

  it("soft deletes someone who reviewed a request", async () => {
    const { deleteUser } = await import("@/lib/users");
    const user = db.insert("users", { email: "reviewed-one@example.org" });
    db.insert("requests", { kind: "close", data: {}, submitterEmail: "x@example.org", status: "declined", reviewedBy: user.id });
    expect(deleteUser(user.id, admin())).toBe("soft");
  });
});
