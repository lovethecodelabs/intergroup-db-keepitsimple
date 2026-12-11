/**
 * Writes a consistent copy of the database (safe while the app runs), and keeps the newest N.
 *
 *   npm run backup                       # to BACKUP_DIR (default data/backups), keeps BACKUP_KEEP (default 30)
 *
 * Run it from cron (see deploy/). Copy BACKUP_DIR off the server too: a backup on the same disk
 * doesn't survive the disk.
 */
import fs from "node:fs";
import path from "node:path";
import { DATABASE_PATH, db } from "../lib/db";

const dir = process.env.BACKUP_DIR ?? path.join(path.dirname(DATABASE_PATH), "backups");
const keep = Number(process.env.BACKUP_KEEP ?? 30);

fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
const file = path.join(dir, `app-${stamp}.db`);
db.sqlite.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
console.log(`Backed up to ${file} (${(fs.statSync(file).size / 1024).toFixed(0)} KB).`);

const old = fs
  .readdirSync(dir)
  .filter((f) => /^app-\d{8}-\d{6}\.db$/.test(f))
  .sort()
  .reverse()
  .slice(keep);
for (const f of old) fs.unlinkSync(path.join(dir, f));
if (old.length) console.log(`Removed ${old.length} older backups.`);
