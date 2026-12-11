import { db, type Diff, type EntityType } from "./db";

const IGNORED = new Set(["id", "createdAt", "updatedAt"]);

/** Field-by-field differences between two records (only keys present in `after`). */
export function diff(before: Record<string, unknown> | null, after: Record<string, unknown>): Diff {
  const out: Diff = {};
  for (const [key, value] of Object.entries(after)) {
    if (IGNORED.has(key) || value === undefined) continue;
    const old = before ? before[key] : null;
    if (JSON.stringify(old ?? null) !== JSON.stringify(value ?? null)) out[key] = [old ?? null, value ?? null];
  }
  return out;
}

export function logChange(entry: {
  userId: number | null;
  entityType: EntityType;
  entityId: number;
  action: string;
  diff?: Diff | null;
  requestId?: number | null;
}) {
  if (entry.action === "update" && entry.diff && Object.keys(entry.diff).length === 0) return;
  db.insert("changes", { ...entry, diff: entry.diff ?? null });
}
