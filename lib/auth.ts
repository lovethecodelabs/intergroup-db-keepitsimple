import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { db, type User } from "./db";
import { emailLinkUrl, sendEmail } from "./email";
import { nowSql } from "./format";

export const SESSION_COOKIE = "session";
const SESSION_DAYS = 30;
const TOKEN_MINUTES = 30;
// After its first use a link keeps working this long, so an email scanner opening it first
// doesn't use it up. It never works past TOKEN_MINUTES from when it was sent.
const REUSE_MINUTES = 15;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sqlTime = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

export type { User };

/** Emails a sign-in link. Does nothing (silently) for unknown addresses. */
export async function sendLoginLink(email: string) {
  const user = db.get<User>("SELECT * FROM users WHERE email = ?", [email.trim().toLowerCase()]);
  if (!user || user.deletedAt) return;
  const token = randomBytes(32).toString("base64url");
  db.run("DELETE FROM login_tokens WHERE expires_at < ?", [nowSql()]);
  db.insert("login_tokens", { tokenHash: hash(token), userId: user.id, expiresAt: sqlTime(Date.now() + TOKEN_MINUTES * 60_000) });
  await sendEmail({
    to: user.email,
    subject: "Sign in to the HACOAA Meeting Database",
    text: `Click to sign in (link expires in ${TOKEN_MINUTES} minutes):\n\n${await emailLinkUrl(`/auth/verify?token=${token}`)}\n\nIf you didn't ask for this, you can ignore this email.`,
  });
}

/** Exchanges a login token for a session cookie. Returns false if the token is invalid, expired, or past its reuse window. */
export async function redeemLoginToken(token: string) {
  const row = db.get<{ tokenHash: string; userId: number; usedAt: string | null }>(
    "SELECT * FROM login_tokens WHERE token_hash = ? AND (used_at IS NULL OR used_at > ?) AND expires_at > ?",
    [hash(token), sqlTime(Date.now() - REUSE_MINUTES * 60_000), nowSql()],
  );
  if (!row) return false;
  const owner = db.get<{ deletedAt: string | null }>("SELECT deleted_at FROM users WHERE id = ?", [row.userId]);
  if (!owner || owner.deletedAt) return false;
  if (!row.usedAt) {
    db.update("login_tokens", row.tokenHash, { usedAt: nowSql() }, "token_hash");
  }
  const sessionId = randomBytes(32).toString("base64url");
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  db.insert("sessions", { idHash: hash(sessionId), userId: row.userId, expiresAt: sqlTime(expires) });
  db.update("users", row.userId, { lastLoginAt: nowSql() });
  (await cookies()).set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // Scoped to the app, so it isn't sent to other sites on the same domain (ls-l.work/…).
    path: process.env.NEXT_PUBLIC_BASE_PATH || "/",
    expires: new Date(expires),
  });
  return true;
}

export async function getUser(): Promise<User | null> {
  const sessionId = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!sessionId) return null;
  await io(); // the database read below happens per request
  return (
    db.get<User>(
      "SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id_hash = ? AND sessions.expires_at > ? AND users.deleted_at IS NULL",
      [hash(sessionId), nowSql()],
    ) ?? null
  );
}

export async function requireUser() {
  const user = await getUser();
  if (!user) redirect("/");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/meetings");
  return user;
}

export async function signOut() {
  const store = await cookies();
  const sessionId = store.get(SESSION_COOKIE)?.value;
  if (sessionId) db.run("DELETE FROM sessions WHERE id_hash = ?", [hash(sessionId)]);
  store.delete({ name: SESSION_COOKIE, path: process.env.NEXT_PUBLIC_BASE_PATH || "/" });
}
