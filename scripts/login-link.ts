/**
 * Prints a one-time sign-in link (good for 30 minutes), for when email isn't set up.
 *
 *   npm run login-link -- you@example.org
 *   npm run login-link -- you@example.org --origin https://ls-l.work
 *
 * Prints the full link and the path relative to the site. The base path comes from BASE_PATH
 * (/intergroup); the origin from --origin, else APP_URL, else https://ls-l.work (also when APP_URL
 * still points at localhost). Run it as the app's user: sudo -u lslwork npm run login-link -- …
 */
import { createHash, randomBytes } from "node:crypto";
import { DATABASE_PATH, db, type User } from "../lib/db";

const DEFAULT_ORIGIN = "https://ls-l.work";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const email = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--origin")?.trim().toLowerCase();
if (!email) {
  console.log("Usage: npm run login-link -- you@example.org [--origin https://ls-l.work]");
  process.exit(1);
}

const basePath = (process.env.BASE_PATH ?? "").trim().replace(/\/+$/, "");
const fromAppUrl = (() => {
  try {
    const u = new URL(process.env.APP_URL ?? "");
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) ? undefined : u.origin;
  } catch {
    return undefined;
  }
})();
const origin = (flag("--origin") ?? fromAppUrl ?? DEFAULT_ORIGIN).replace(/\/+$/, "");

const user = db.get<User>("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [email]);
if (!user) {
  console.log(`No user ${email} in ${DATABASE_PATH}.`);
  console.log(`Add one first:  sudo -u lslwork npm run user:add -- ${email} "Your Name" admin`);
  process.exit(1);
}

const token = randomBytes(32).toString("base64url");
const expires = new Date(Date.now() + 30 * 60_000).toISOString().replace("T", " ").slice(0, 19);
db.insert("login_tokens", { tokenHash: createHash("sha256").update(token).digest("hex"), userId: user.id, expiresAt: expires });

const path = `${basePath}/auth/verify?token=${token}`;
console.log(`Sign-in link for ${user.email} (${user.role}), good for 30 minutes:\n`);
console.log(`  Full link:      ${origin}${path}`);
console.log(`  Relative link:  ${path}`);
if (!basePath) console.log(`\n  Note: BASE_PATH is empty. For ls-l.work/intergroup set BASE_PATH=/intergroup in .env.local and rebuild.`);
