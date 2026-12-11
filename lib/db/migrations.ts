import type { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

/**
 * Schema changes after the first release, in order. Each runs once, in a transaction, and bumps
 * PRAGMA user_version. Add new ones to the end; never edit one that has shipped.
 */
const MIGRATIONS: string[] = [
  // 1: (example) ALTER TABLE meetings ADD COLUMN something text;
];

const SCHEMA_FILE = path.join(process.cwd(), "db", "schema.sql");

export function migrate(sqlite: DatabaseSync) {
  sqlite.exec(fs.readFileSync(SCHEMA_FILE, "utf8"));
  const version = Number((sqlite.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  for (let i = version; i < MIGRATIONS.length; i++) {
    sqlite.exec("BEGIN");
    try {
      sqlite.exec(MIGRATIONS[i]);
      sqlite.exec(`PRAGMA user_version = ${i + 1}`);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}
