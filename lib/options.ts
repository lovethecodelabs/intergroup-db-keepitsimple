import "server-only";
import { db, type Location } from "./db";
import { listRegions } from "./regions";

/** Choices for the meeting form. */
export function formOptions() {
  const locations = db
    .all<Location>("SELECT * FROM locations")
    .map((l) => ({ id: l.id, label: l.name ? `${l.name} — ${l.formattedAddress}` : l.formattedAddress }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const groups = db
    .all<{ name: string }>("SELECT name FROM groups")
    .map((g) => g.name)
    .sort((a, b) => a.localeCompare(b));
  const regions = listRegions().map((r) => ({ id: r.id, label: r.label }));
  // Types used by at least one active meeting.
  const typesInUse = [
    ...new Set(db.all<{ types: string[] }>("SELECT types FROM meetings WHERE archived_at IS NULL").flatMap((m) => m.types)),
  ];
  return { locations, groups, regions, typesInUse };
}
