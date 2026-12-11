/** npm run user:add -- someone@example.org "Their Name" [admin|editor] */
import { db, type User } from "../lib/db";

const [email, name, role = "admin"] = process.argv.slice(2);
if (!email) {
  console.error('Usage: npm run user:add -- email@example.org "Name" [admin|editor]');
  process.exit(1);
}
const normalized = email.trim().toLowerCase();
const existing = db.get<User>("SELECT * FROM users WHERE email = ?", [normalized]);
if (existing) {
  // Also restores a deleted user.
  db.update("users", existing.id, { name: name ?? existing.name, role: role as "admin" | "editor", deletedAt: null });
  console.log(`${existing.deletedAt ? "Restored" : "Updated"} ${normalized} (${role})`);
} else {
  db.insert("users", { email: normalized, name: name ?? null, role: role as "admin" | "editor" });
  console.log(`Added ${normalized} (${role})`);
}
