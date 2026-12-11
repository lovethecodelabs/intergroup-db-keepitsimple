import "server-only";
import { db, type User } from "./db";
import { logChange } from "./history";
import { nowSql } from "./format";

/**
 * Whether someone has done anything the history keeps: a change to anything but their own user
 * record, or a reviewed request.
 */
export function hasHistory(id: number) {
  const change = db.get(
    "SELECT id FROM changes WHERE user_id = :id AND (entity_type <> 'user' OR entity_id <> :id) LIMIT 1",
    { id },
  );
  const review = db.get("SELECT id FROM requests WHERE reviewed_by = ? LIMIT 1", [id]);
  return Boolean(change || review);
}

/**
 * Deletes a user. Someone with history is soft deleted, so the history can still say who did what;
 * anyone else is removed for good. Either way their sessions and sign-in links go, and the
 * deletion is logged. Returns which it was, or null if there was no one to delete.
 */
export function deleteUser(id: number, adminId: number): "hard" | "soft" | null {
  const user = db.find("users", id) as User | undefined;
  if (!user || user.deletedAt) return null;
  return db.transaction(() => {
    db.run("DELETE FROM sessions WHERE user_id = ?", [id]);
    db.run("DELETE FROM login_tokens WHERE user_id = ?", [id]);

    if (hasHistory(id)) {
      const now = nowSql();
      db.update("users", id, { deletedAt: now, updatedAt: now });
      logChange({ userId: adminId, entityType: "user", entityId: id, action: "delete", diff: { deletedAt: [null, now] } });
      return "soft" as const;
    }

    // Their own sign-up is the only entry under their id: keep it, without the link to the deleted row.
    db.run("UPDATE changes SET user_id = NULL WHERE user_id = ?", [id]);
    db.run("DELETE FROM users WHERE id = ?", [id]);
    logChange({
      userId: adminId,
      entityType: "user",
      entityId: id,
      action: "delete",
      diff: { email: [user.email, null], ...(user.name ? { name: [user.name, null] } : {}), role: [user.role, null] },
    });
    return "hard" as const;
  });
}
