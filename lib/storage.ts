import fs from "node:fs/promises";
import path from "node:path";

/**
 * Where the published feed is written. Point nginx at this file (see deploy/nginx.conf) so the
 * public feed keeps being served even while the app is stopped. FEED_PATH overrides the default;
 * LOCAL_FEED_PATH is kept as an alias for tests.
 */
export const LOCAL_FEED_PATH =
  process.env.FEED_PATH ?? process.env.LOCAL_FEED_PATH ?? path.join(process.cwd(), "data", "feed", "meetings.json");

/** Optional extra copies, e.g. into a web root on another vhost: FEED_COPIES=/var/www/hacoaa/meetings.json,… */
const COPIES = (process.env.FEED_COPIES ?? "").split(",").map((p) => p.trim()).filter(Boolean);

/** Writes a file atomically: a temp file renamed into place, so readers see the old feed or the new one. */
async function writeAtomic(file: string, body: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(temp, body);
  await fs.chmod(temp, 0o644);
  await fs.rename(temp, file);
}

/** Writes the feed to FEED_PATH and any FEED_COPIES. */
export async function putFeed(body: string) {
  await writeAtomic(LOCAL_FEED_PATH, body);
  for (const copy of COPIES) await writeAtomic(copy, body);
  return { written: [LOCAL_FEED_PATH, ...COPIES] };
}
