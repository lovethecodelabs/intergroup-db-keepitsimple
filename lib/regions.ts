import { db, type Region } from "./db";

export type RegionRow = Region;

/** All regions with their full path, e.g. { id, path: ["San Pedro", "Downtown"], label: "San Pedro > Downtown" } */
export function listRegions() {
  const rows = db.all<Region>("SELECT * FROM regions");
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pathOf = (r: RegionRow): string[] => {
    const parent = r.parentId ? byId.get(r.parentId) : undefined;
    return parent ? [...pathOf(parent), r.name] : [r.name];
  };
  return rows
    .map((r) => ({ id: r.id, path: pathOf(r), label: pathOf(r).join(" > ") }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function regionPath(id: number | null | undefined): string[] {
  if (!id) return [];
  return listRegions().find((r) => r.id === id)?.path ?? [];
}

/** Finds or creates a region from a path like "Long Beach > East Long Beach". */
export function ensureRegion(label: string): number | null {
  const parts = label.split(">").map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  let parentId: number | null = null;
  for (const name of parts) {
    const existing: Region | undefined =
      parentId == null
        ? db.get<Region>("SELECT * FROM regions WHERE name = ? AND parent_id IS NULL", [name])
        : db.get<Region>("SELECT * FROM regions WHERE name = ? AND parent_id = ?", [name, parentId]);
    parentId = existing ? existing.id : db.insert("regions", { name, parentId }).id;
  }
  return parentId;
}
