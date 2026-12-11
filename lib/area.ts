/**
 * District group records (D04 by default). The app imports every group in AREA_DISTRICTS that
 * isn't marked Inactive into area_groups, to suggest in the group form's service number field, and
 * refreshes the record stored on each linked group. `npm run sync:district` runs the import by hand.
 *
 * Sources, first one configured wins:
 *   DISTRICT_CSV=/path/to/d04-groups.csv     a CSV export (any spreadsheet)
 *   DISTRICT_JSON_URL=https://…              a JSON array of records (objects keyed by column name)
 *   AIRTABLE_TOKEN + AIRTABLE_BASE_ID        an Airtable base (AIRTABLE_TABLE, default "Groups")
 * Column names are matched loosely ("Group ID", "Service Number", "GSO #" …); see FIELD_ALIASES.
 */
import fs from "node:fs";
import { parse } from "csv-parse/sync";
import { db, type AreaGroup, type Group } from "./db";
import { nowSql } from "./format";
import { cleanServiceNumber } from "./normalize";

/** Canonical column names, as the Area's Airtable names them. */
export const AREA_FIELDS = {
  serviceNumber: "Group ID",
  name: "Group Name",
  city: "Group City",
  district: "District",
  status: "Group Status",
} as const;

/** Other names a CSV or JSON export may use for each field (compared ignoring case and punctuation). */
const FIELD_ALIASES: Record<keyof typeof AREA_FIELDS, string[]> = {
  serviceNumber: ["Group ID", "Service Number", "GSO Number", "GSO #", "GSO ID", "Group Number", "Service #"],
  name: ["Group Name", "Name", "Group"],
  city: ["Group City", "City"],
  district: ["District", "District Number", "Dist"],
  status: ["Group Status", "Status"],
};

/** Districts whose groups are imported, by the number the District column starts with ("04 Harbor"). */
export const AREA_DISTRICTS = (process.env.AREA_DISTRICTS ?? "04")
  .split(",")
  .map((d) => d.trim().padStart(2, "0"))
  .filter(Boolean);

const SYNC_EVERY_HOURS = 24;
const CHECK_EVERY_MINUTES = 60;

export type AreaRecord = { id: string; fields: Record<string, unknown> };
export type { AreaGroup };
/** What the service number field shows for a group. */
export type AreaSuggestion = Pick<AreaGroup, "serviceNumber" | "name" | "city">;

const airtableConfigured = () => Boolean(process.env.AIRTABLE_TOKEN && process.env.AIRTABLE_BASE_ID);
export const areaConfigured = () => Boolean(process.env.DISTRICT_CSV || process.env.DISTRICT_JSON_URL || airtableConfigured());

const fieldKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, "");

/** Renames a record's columns to AREA_FIELDS names where an alias matches; other columns are kept. */
export function canonicalFields(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fields };
  for (const [field, aliases] of Object.entries(FIELD_ALIASES) as [keyof typeof AREA_FIELDS, string[]][]) {
    const canonical = AREA_FIELDS[field];
    if (out[canonical] != null && out[canonical] !== "") continue;
    const keys = aliases.map(fieldKey);
    const match = Object.keys(fields).find((k) => keys.includes(fieldKey(k)));
    if (match) {
      out[canonical] = fields[match];
      if (match !== canonical) delete out[match];
    }
  }
  return out;
}

/** Records from a CSV export. */
export function readAreaCsv(text: string): AreaRecord[] {
  const rows = parse(text, { columns: true, skip_empty_lines: true, bom: true, trim: true }) as Record<string, string>[];
  return rows.map((fields, i) => ({ id: `csv${i + 1}`, fields: canonicalFields(fields) }));
}

async function fetchAirtable(): Promise<AreaRecord[]> {
  const base = process.env.AIRTABLE_BASE_ID;
  const table = process.env.AIRTABLE_TABLE || "Groups";
  const records: AreaRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`https://api.airtable.com/v0/${base}/${encodeURIComponent(table)}`);
    if (offset) url.searchParams.set("offset", offset);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.AIRTABLE_TOKEN}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Airtable ${res.status}: ${await res.text()}`);
    const page = (await res.json()) as { records: AreaRecord[]; offset?: string };
    records.push(...page.records.map((r) => ({ ...r, fields: canonicalFields(r.fields) })));
    offset = page.offset;
  } while (offset);
  return records;
}

/** Every record from the configured district source. */
export async function fetchAreaRecords(): Promise<AreaRecord[]> {
  if (process.env.DISTRICT_CSV) return readAreaCsv(fs.readFileSync(process.env.DISTRICT_CSV, "utf8"));
  if (process.env.DISTRICT_JSON_URL) {
    const res = await fetch(process.env.DISTRICT_JSON_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`District JSON ${res.status}`);
    const body = (await res.json()) as unknown;
    const list = Array.isArray(body) ? body : ((body as { records?: unknown[] }).records ?? []);
    return list.map((r, i) => {
      const rec = r as Record<string, unknown>;
      const fields = (rec.fields as Record<string, unknown>) ?? rec;
      return { id: String(rec.id ?? `json${i + 1}`), fields: canonicalFields(fields) };
    });
  }
  return fetchAirtable();
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : null);
const statuses = (record: AreaRecord) => {
  const value = record.fields[AREA_FIELDS.status];
  return (Array.isArray(value) ? value : value ? [value] : []).map(String);
};

/** "04", "4", "District 4", "04 Harbor" → "04". */
function districtNumber(value: string | null) {
  const digits = value?.match(/\d+/)?.[0];
  return digits ? digits.padStart(2, "0") : undefined;
}

/**
 * Replaces area_groups with the records in AREA_DISTRICTS that have a valid service number and a
 * name and aren't Inactive, and refreshes the record on every group linked to one of them. A source
 * with no District column (say, a CSV of only D04's groups) keeps every row.
 */
export function storeAreaRecords(records: AreaRecord[]) {
  const syncedAt = nowSql();
  const byNumber = new Map<string, AreaGroup>();
  for (const record of records) {
    const serviceNumber = cleanServiceNumber(record.fields[AREA_FIELDS.serviceNumber]);
    const name = text(record.fields[AREA_FIELDS.name]);
    const status = statuses(record);
    const district = text(record.fields[AREA_FIELDS.district]);
    if (!serviceNumber || !name || status.some((s) => /inactive/i.test(s))) continue;
    if (district && !AREA_DISTRICTS.includes(districtNumber(district) ?? "")) continue;
    // A few numbers appear on more than one record: keep the Active one.
    if (byNumber.has(serviceNumber) && !status.some((s) => /^active$/i.test(s))) continue;
    byNumber.set(serviceNumber, {
      serviceNumber,
      name,
      city: text(record.fields[AREA_FIELDS.city]),
      district,
      status: status.join(", ") || null,
      record: record.fields,
      syncedAt,
    });
  }

  let linked = 0;
  db.transaction(() => {
    db.run("DELETE FROM area_groups");
    for (const row of byNumber.values()) db.insert("area_groups", row);
    for (const group of db.all<Group>("SELECT * FROM groups WHERE area_id IS NOT NULL")) {
      const match = byNumber.get(group.areaId!);
      if (!match) continue;
      db.update("groups", group.id, { areaRecord: match.record, areaSyncedAt: syncedAt });
      linked++;
    }
  });
  return { imported: byNumber.size, linked };
}

/** Imports from the district source now. Returns null when none is configured. */
export async function syncArea() {
  if (!areaConfigured()) return null;
  return storeAreaRecords(await fetchAreaRecords());
}

/** When area_groups was last imported, or null if never. */
export function lastAreaSync(): string | null {
  return db.get<{ at: string | null }>("SELECT max(synced_at) AS at FROM area_groups")?.at ?? null;
}

export function areaSyncDue(now = Date.now()) {
  const last = lastAreaSync();
  return !last || now - Date.parse(`${last.replace(" ", "T")}Z`) >= SYNC_EVERY_HOURS * 3_600_000;
}

const g = globalThis as { __areaSchedule?: NodeJS.Timeout };

/** Imports once a day while the server runs (checked hourly, and once right after it starts). */
export function startAreaSchedule() {
  if (!areaConfigured() || g.__areaSchedule) return;
  const check = async () => {
    if (!areaSyncDue()) return;
    try {
      const result = await syncArea();
      console.log(`District sync: imported ${result?.imported} groups, linked ${result?.linked}.`);
      // Linked groups publish their district in group_notes. Imported here, not at the top, to keep
      // lib/area free of the feed's Next.js imports when scripts load it.
      const { schedulePublish } = await import("./feed");
      schedulePublish();
    } catch (error) {
      console.error("District sync failed:", error);
    }
  };
  setTimeout(check, 10_000).unref();
  g.__areaSchedule = setInterval(check, CHECK_EVERY_MINUTES * 60_000).unref();
}

/** The district group with this service number, if it was imported. */
export function findAreaGroup(serviceNumber: string | null | undefined): AreaGroup | undefined {
  if (!serviceNumber) return undefined;
  return db.find("area_groups", serviceNumber, "service_number");
}

/** District groups whose name, city or service number contains every word of the query. */
export function searchAreaGroups(query: string, limit = 8): AreaSuggestion[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return [];
  const haystack = "lower(name || ' ' || coalesce(city, '') || ' ' || service_number)";
  const params: Record<string, unknown> = { limit, first: words[0] };
  words.forEach((w, i) => (params[`w${i}`] = w));
  return db.all<AreaSuggestion>(
    `SELECT service_number, name, city FROM area_groups
     WHERE ${words.map((_, i) => `instr(${haystack}, :w${i}) > 0`).join(" AND ")}
     ORDER BY instr(lower(name), :first) <> 1, name
     LIMIT :limit`,
    params,
  );
}

/** How the group page lays out a group's Area record. */
/** Each row is one label and value, or two shown side by side. */
export type AreaRecordRow = [string, string][];
export type AreaRecordView = { name: string | null; group: AreaRecordRow[]; meeting: AreaRecordRow[] };

// An inner array is a row of fields shown side by side.
const GROUP_ORDER = [
  ["Group ID", "FNV"],
  "Group Status",
  ["District", "Sub District"],
  "Group Language",
  ["Group Start", "Group Status Check"],
  "Group Contact - Name",
  "Group Contact - #",
  ["Created", "Last Modified"],
];
const MEETING_ORDER = [["Meeting Day", "Meeting Time"], "Type/Format", "Format", "Language / Idioma", "First meeting date", "Group Location"];
const ADDRESS_PARTS = ["Group Address", "Group City", "Group State", "Group Zip"];
/** Columns the card leaves out. */
const HIDDEN = ["Members"];
const LABELS: Record<string, string> = { "Group ID": "Service number" };
const isRecordIds = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && /^rec[A-Za-z0-9]{14}$/.test(v));

/** "2022-02-25" or "2022-02-25T18:00:00.000Z" → "Feb 25, 2022"; anything else as it is. */
export function formatAreaValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatAreaValue).join(", ");
  const text = String(value ?? "").trim();
  const date = text.match(/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/);
  if (!date) return text;
  return new Date(date[1] ? text : `${text}T00:00:00Z`).toLocaleDateString("en-US", {
    // A bare date is a calendar day; a timestamp is shown as the day it was here.
    timeZone: date[1] ? "America/Los_Angeles" : "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Splits a group's Area record into its name, then the group's details, then its meeting info.
 * Street, city, state and ZIP become one address line under the location; Members and links to other Airtable records
 * are left out.
 */
export function areaRecordView(record: Record<string, unknown>): AreaRecordView {
  const values = new Map<string, string>();
  for (const [key, value] of Object.entries(record)) {
    if (key === AREA_FIELDS.name || ADDRESS_PARTS.includes(key) || HIDDEN.includes(key) || isRecordIds(value)) continue;
    const text = formatAreaValue(value);
    if (text) values.set(key, text);
  }
  const part = (key: string) => formatAreaValue(record[key]);
  const street = part("Group Address");
  const cityLine = [part("Group City"), [part("Group State"), part("Group Zip")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const address = [street, cityLine].filter(Boolean).join(", ");
  // The address goes on its own line under the location's name, without a label of its own.
  const location = [values.get("Group Location"), address].filter(Boolean).join("\n");
  if (location) values.set("Group Location", location);

  const take = (rows: (string | string[])[]): AreaRecordRow[] =>
    rows.flatMap((row) => {
      const items = (Array.isArray(row) ? row : [row]).flatMap((key) => {
        const value = values.get(key);
        values.delete(key);
        return value ? [[LABELS[key] ?? key, value] as [string, string]] : [];
      });
      return items.length ? [items] : [];
    });
  const group = take(GROUP_ORDER);
  const meeting = take(MEETING_ORDER);
  // Columns the Area adds later go with the group details.
  group.push(...[...values].map(([key, value]) => [[LABELS[key] ?? key, value]] as AreaRecordRow));
  return { name: formatAreaValue(record[AREA_FIELDS.name]) || null, group, meeting };
}
