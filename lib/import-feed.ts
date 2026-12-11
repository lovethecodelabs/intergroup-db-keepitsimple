/**
 * Imports meetings from a Meeting Guide JSON feed: the format 12 Step Meeting List (TSML) serves at
 * /wp-admin/admin-ajax.php?action=meetings, and the format this app publishes.
 *
 * Each source has a short name ("hacoaa", "d04"). Meetings remember their source and the slug they
 * have there, so importing again updates them instead of adding copies. Re-imports never overwrite
 * a meeting an editor has changed here since it was imported (it's listed in the report instead),
 * never change saved locations, and add a meeting that another source already lists (same day, time,
 * address and name) only once.
 */
import { db, type Group, type Location, type Meeting } from "./db";
import { diff } from "./history";
import { localToUtc, nowSql } from "./format";
import { MEETING_TYPES, withDefaultLanguage } from "./meeting-types";
import {
  clean,
  cleanEmail,
  cleanNotes,
  cleanUrl,
  checkCashtag,
  checkPaypal,
  checkVenmo,
  checkWebsite,
  groupKey,
  isApproximateAddress,
  parseTime,
  slugify,
} from "./normalize";
import { ensureRegion } from "./regions";

/** Built-in sources. Any other name works with an explicit URL or file. */
export const SOURCES: Record<string, { label: string; url?: string }> = {
  hacoaa: {
    label: "HACOAA (hacoaa.org)",
    url: process.env.HACOAA_FEED_URL || "https://hacoaa.org/wp-admin/admin-ajax.php?action=meetings",
  },
  d04: { label: "District 04", url: process.env.D04_FEED_URL || undefined },
};

/** One meeting as a Meeting Guide feed gives it (only the fields this importer reads). */
export type FeedMeeting = {
  name?: unknown;
  slug?: unknown;
  day?: unknown;
  time?: unknown;
  end_time?: unknown;
  types?: unknown;
  notes?: unknown;
  conference_url?: unknown;
  conference_url_notes?: unknown;
  conference_phone?: unknown;
  conference_phone_notes?: unknown;
  attendance_option?: unknown;
  location?: unknown;
  location_notes?: unknown;
  formatted_address?: unknown;
  address?: unknown;
  city?: unknown;
  state?: unknown;
  postal_code?: unknown;
  country?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  region?: unknown;
  sub_region?: unknown;
  regions?: unknown;
  group?: unknown;
  group_id?: unknown;
  group_notes?: unknown;
  website?: unknown;
  url?: unknown;
  email?: unknown;
  venmo?: unknown;
  paypal?: unknown;
  square?: unknown;
  updated?: unknown;
};

export type ImportReport = {
  source: string;
  dryRun: boolean;
  inFeed: number;
  created: string[];
  updated: string[];
  unchanged: number;
  /** Changed in the feed, but an editor changed it here since the last import: left alone. */
  editedHere: string[];
  /** Already listed by another source or made here. */
  duplicates: string[];
  archived: string[];
  groupsCreated: string[];
  locationsCreated: string[];
  notes: Record<string, string[]>;
};

const USER_AGENT = "aa-intergroup (+https://github.com/code4recovery/spec)";

/** Downloads a feed. WordPress hosts often block requests without a browser-like user agent. */
export async function fetchFeed(url: string): Promise<FeedMeeting[]> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${url} answered ${res.status} ${res.statusText}`);
  return parseFeed(await res.text());
}

export function parseFeed(text: string): FeedMeeting[] {
  const body = JSON.parse(text.replace(/^﻿/, "")) as unknown;
  if (!Array.isArray(body)) throw new Error("The feed isn't a JSON array of meetings.");
  return body as FeedMeeting[];
}

const num = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Feed times are "19:00" or "19:00:00". */
const feedTime = (v: unknown) => parseTime(clean(v)?.slice(0, 5));

/** A feed day: 0–6, "0"–"6", or an array of them (one meeting per day). Empty is by appointment. */
function feedDays(v: unknown): (number | null)[] {
  const list = Array.isArray(v) ? v : [v];
  const days = list.map(num).filter((d): d is number => d != null && d >= 0 && d <= 6 && Number.isInteger(d));
  return days.length ? [...new Set(days)] : [null];
}

function feedAddress(m: FeedMeeting) {
  const formatted = clean(m.formatted_address);
  if (formatted) return formatted;
  const parts = [clean(m.address), clean(m.city), [clean(m.state), clean(m.postal_code)].filter(Boolean).join(" "), clean(m.country)];
  return parts.filter(Boolean).join(", ") || null;
}

/** "Long Beach > Bixby Knolls" from regions[], or region / sub_region, or the address's city. */
function feedRegion(m: FeedMeeting, address: string | null) {
  if (Array.isArray(m.regions) && m.regions.length) return m.regions.map((r) => clean(r)).filter(Boolean).join(" > ");
  const region = clean(m.region);
  if (region) return [region, clean(m.sub_region)].filter(Boolean).join(" > ");
  if (clean(m.city)) return clean(m.city);
  // "123 Main St, San Pedro, CA 90731, USA" → "San Pedro"
  const parts = address?.split(",").map((p) => p.trim()) ?? [];
  return parts.length >= 3 ? parts[parts.length - 3] : null;
}

/** TSML attendance markers: this app works attendance out from the address and link, so they're dropped quietly. */
const ATTENDANCE_CODES = new Set(["ONL", "HY", "TC-ONL"]);

const dupKey = (day: number | null, time: string | null, address: string | null, name: string) =>
  [day ?? "", time ?? "", (address ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), groupKey(name)].join("|");

/** Whether an editor (or an approved request) changed the meeting since its last import. */
function editedSinceImport(meetingId: number) {
  const row = db.get<{ lastImport: number | null; lastEdit: number | null }>(
    `SELECT
       (SELECT max(id) FROM changes WHERE entity_type = 'meeting' AND entity_id = :id AND action = 'import') AS last_import,
       (SELECT max(id) FROM changes WHERE entity_type = 'meeting' AND entity_id = :id AND action <> 'import'
          AND (user_id IS NOT NULL OR request_id IS NOT NULL)) AS last_edit`,
    { id: meetingId },
  );
  return row?.lastEdit != null && (row.lastImport == null || row.lastEdit > row.lastImport);
}

class DryRun extends Error {}

/**
 * Imports a feed's meetings under `source`. With dryRun everything runs inside a transaction that's
 * rolled back, so the report is exactly what a real import would do.
 */
export function importFeed(
  source: string,
  feed: FeedMeeting[],
  options: { dryRun?: boolean; archiveMissing?: boolean } = {},
): ImportReport {
  const report: ImportReport = {
    source,
    dryRun: Boolean(options.dryRun),
    inFeed: feed.length,
    created: [],
    updated: [],
    unchanged: 0,
    editedHere: [],
    duplicates: [],
    archived: [],
    groupsCreated: [],
    locationsCreated: [],
    notes: {},
  };
  const note = (section: string, message: string) => (report.notes[section] ??= []).push(message);
  const log = (entityType: "meeting" | "group" | "location", entityId: number, d?: Record<string, [unknown, unknown]>) =>
    db.insert("changes", { entityType, entityId, action: "import", diff: d && Object.keys(d).length ? d : null });

  try {
    db.transaction(() => {
      const groupsByKey = new Map(db.all<Group>("SELECT * FROM groups").map((g) => [groupKey(g.name), g]));
      const groupFor = (m: FeedMeeting): number | null => {
        const name = clean(m.group);
        if (!name) return null;
        const existing = groupsByKey.get(groupKey(name));
        if (existing) return existing.id;
        // TSML's group_id is the group's WordPress post id, not a GSO service number: it's kept as the
        // group's id in the source, and the service number is left for an editor (or the D04 list) to set.
        const row = db.insert("groups", {
          name,
          notes: cleanNotes(m.group_notes),
          intergroupId: m.group_id != null && m.group_id !== "" ? `${source}:${m.group_id}` : null,
        });
        groupsByKey.set(groupKey(name), row);
        report.groupsCreated.push(name);
        log("group", row.id);
        return row.id;
      };

      const locationFor = (m: FeedMeeting, address: string, region: string | null): number => {
        const known = db.get<Location>("SELECT * FROM locations WHERE lower(formatted_address) = ?", [address.toLowerCase()]);
        const latitude = num(m.latitude);
        const longitude = num(m.longitude);
        if (known) {
          // Saved locations belong to the editors; only a missing pin is filled in.
          if (known.latitude == null && latitude != null && longitude != null) {
            db.update("locations", known.id, { latitude, longitude, geocodedLatitude: latitude, geocodedLongitude: longitude });
          }
          return known.id;
        }
        const row = db.insert("locations", {
          name: clean(m.location),
          formattedAddress: address,
          latitude,
          longitude,
          geocodedLatitude: latitude,
          geocodedLongitude: longitude,
          regionId: region ? ensureRegion(region) : null,
          notes: cleanNotes(m.location_notes),
        });
        report.locationsCreated.push(address);
        if (latitude == null) note("Locations with no coordinates (add a pin)", address);
        if (!region) note("Locations with no region", address);
        log("location", row.id);
        return row.id;
      };

      // Everything already listed, from any source, for spotting the same meeting twice.
      const listed = new Map<string, Meeting>();
      const locationAddress = new Map(db.all<Location>("SELECT * FROM locations").map((l) => [l.id, l.formattedAddress]));
      for (const m of db.all<Meeting>("SELECT * FROM meetings WHERE archived_at IS NULL")) {
        const address = m.locationId ? locationAddress.get(m.locationId) ?? null : m.approximateAddress;
        listed.set(dupKey(m.day, m.time, address, m.name), m);
      }

      const seen = new Set<string>();
      for (const [index, m] of feed.entries()) {
        const name = clean(m.name);
        if (!name) {
          note("Skipped: no name", `row ${index + 1}`);
          continue;
        }
        const baseSlug = clean(m.slug) ?? slugify(name);
        const days = feedDays(m.day);
        for (const day of days) {
          const sourceId = days.length > 1 ? `${baseSlug}-${day}` : baseSlug;
          if (seen.has(sourceId)) {
            note("Skipped: slug appears twice in the feed", sourceId);
            continue;
          }
          seen.add(sourceId);

          const time = feedTime(m.time);
          if (day != null && !time) note("No readable start time", `${sourceId}: "${String(m.time ?? "")}"`);

          // Types: Meeting Guide codes. Unknown codes are dropped; English is added if no language is.
          const rawTypes = (Array.isArray(m.types) ? m.types : typeof m.types === "string" ? m.types.split(",") : []).map((t) =>
            String(t).trim(),
          );
          const unknown = rawTypes.filter((t) => t && !(t in MEETING_TYPES) && !ATTENDANCE_CODES.has(t));
          if (unknown.length) note("Unknown type codes dropped", `${sourceId}: ${unknown.join(", ")}`);
          let types = rawTypes.filter((t) => t in MEETING_TYPES);
          const attendance = clean(m.attendance_option);
          if (attendance === "inactive" && !types.includes("TC") && "TC" in MEETING_TYPES) types.push("TC");
          types = [...new Set(withDefaultLanguage(types))].sort();

          const address = feedAddress(m);
          const conferenceUrl = cleanUrl(m.conference_url);
          const conferencePhone = clean(m.conference_phone);
          const online =
            attendance === "online" ||
            (!address && Boolean(conferenceUrl || conferencePhone)) ||
            (attendance !== "in_person" && attendance !== "hybrid" && Boolean(conferenceUrl || conferencePhone) && isApproximateAddress(address));
          const region = feedRegion(m, address);
          if (!online && !address) {
            note("Skipped: in person with no address", sourceId);
            continue;
          }

          const dup = listed.get(dupKey(day, time, address, name));
          const existing = db.get<Meeting>("SELECT * FROM meetings WHERE source = ? AND source_id = ?", [source, sourceId]);
          if (!existing && dup && dup.source !== source) {
            report.duplicates.push(`${sourceId} (already listed as ${dup.slug}${dup.source ? ` from ${dup.source}` : ""})`);
            continue;
          }

          const website = checkWebsite(m.website ?? m.url);
          const venmo = checkVenmo(m.venmo);
          const paypal = checkPaypal(m.paypal);
          const square = checkCashtag(m.square);
          if (website === undefined) note("Website not a web address, dropped", `${sourceId}: ${String(m.website ?? m.url)}`);
          if (venmo === undefined || paypal === undefined || square === undefined) note("7th Tradition handle not recognized, dropped", sourceId);

          const values = {
            name,
            day,
            time,
            endTime: feedTime(m.end_time),
            types,
            notes: cleanNotes(m.notes),
            groupId: groupFor(m),
            locationId: online ? null : locationFor(m, address!, region),
            approximateAddress: online ? address : null,
            latitude: online ? num(m.latitude) : null,
            longitude: online ? num(m.longitude) : null,
            regionId: online && region ? ensureRegion(region) : null,
            conferenceUrl: conferenceUrl,
            conferenceUrlNotes: cleanNotes(m.conference_url_notes),
            conferencePhone: conferencePhone,
            conferencePhoneNotes: cleanNotes(m.conference_phone_notes),
            website: website ?? null,
            email: cleanEmail(m.email),
            venmo: venmo ?? null,
            paypal: paypal ?? null,
            square: square ?? null,
          };
          if (online && !conferenceUrl && !conferencePhone && !types.includes("TC")) note("Online meetings with no link or phone", sourceId);

          if (existing) {
            // Most hacoaa.org meetings have no group in the feed: keep one given here (groups:map, an editor).
            if (values.groupId == null && existing.groupId != null) values.groupId = existing.groupId;
            const changes = diff(existing as unknown as Record<string, unknown>, values);
            const reopened = existing.archivedAt != null;
            if (!Object.keys(changes).length && !reopened) {
              report.unchanged++;
              continue;
            }
            if (editedSinceImport(existing.id)) {
              report.editedHere.push(`${existing.slug}: ${Object.keys(changes).join(", ") || "reopened"}`);
              continue;
            }
            db.update("meetings", existing.id, { ...values, archivedAt: null, updatedAt: nowSql() });
            if (reopened) changes.archivedAt = [existing.archivedAt, null];
            log("meeting", existing.id, changes);
            report.updated.push(`${existing.slug}: ${Object.keys(changes).join(", ")}`);
            continue;
          }

          // Keep the source's slug where it's free, so links (and TSML's "Request a change") still match.
          let slug = slugify(sourceId) || slugify(name) || "meeting";
          if (db.get("SELECT id FROM meetings WHERE slug = ?", [slug])) slug = `${source}-${slug}`;
          for (let i = 2; db.get("SELECT id FROM meetings WHERE slug = ?", [slug]); i++) slug = `${source}-${slugify(sourceId)}-${i}`;

          const updated = clean(m.updated);
          const stamp = updated && /^\d{4}-\d{2}-\d{2}/.test(updated) ? localToUtc(`${updated.slice(0, 10)} ${updated.slice(11, 19) || "00:00:00"}`) : undefined;
          const row = db.insert("meetings", {
            ...values,
            slug,
            source,
            sourceId,
            ...(stamp && !Number.isNaN(Date.parse(stamp.replace(" ", "T") + "Z")) ? { createdAt: stamp, updatedAt: stamp } : {}),
          });
          log("meeting", row.id);
          listed.set(dupKey(day, time, address, name), row);
          report.created.push(slug);
        }
      }

      if (options.archiveMissing) {
        for (const m of db.all<Meeting>("SELECT * FROM meetings WHERE source = ? AND archived_at IS NULL", [source])) {
          if (seen.has(m.sourceId ?? "")) continue;
          if (editedSinceImport(m.id)) {
            report.editedHere.push(`${m.slug}: gone from the feed (kept: edited here)`);
            continue;
          }
          db.update("meetings", m.id, { archivedAt: nowSql(), updatedAt: nowSql() });
          db.insert("changes", { entityType: "meeting", entityId: m.id, action: "import", diff: { archivedAt: [null, "gone from feed"] } });
          report.archived.push(m.slug);
        }
      }

      if (options.dryRun) throw new DryRun();
    });
  } catch (error) {
    if (!(error instanceof DryRun)) throw error;
  }
  return report;
}

/** The report as plain text, for the command line and the Imports page. */
export function formatReport(r: ImportReport) {
  const lines = [
    `${r.dryRun ? "Preview of import" : "Imported"} from ${r.source}: ${r.inFeed} meetings in the feed.`,
    `  ${r.created.length} new, ${r.updated.length} updated, ${r.unchanged} unchanged, ${r.duplicates.length} already listed, ${r.editedHere.length} left alone (edited here)${r.archived.length ? `, ${r.archived.length} archived` : ""}.`,
    `  ${r.groupsCreated.length} new groups, ${r.locationsCreated.length} new locations.`,
  ];
  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    const unique = [...new Set(items)];
    lines.push("", `## ${title} (${unique.length})`, ...unique.map((i) => `  - ${i}`));
  };
  section("New meetings", r.created);
  section("Updated", r.updated);
  section("Left alone: edited here since the last import", r.editedHere);
  section("Already listed (not added again)", r.duplicates);
  section("Archived: no longer in the feed", r.archived);
  section("New groups", r.groupsCreated);
  section("New locations", r.locationsCreated);
  for (const [title, items] of Object.entries(r.notes)) section(title, items);
  return lines.join("\n");
}

/** The last import from a source, from the history. */
export function lastImport(source: string) {
  return (
    db.get<{ at: string | null; n: number }>(
      `SELECT max(c.created_at) AS at, count(DISTINCT m.id) AS n
       FROM meetings m LEFT JOIN changes c ON c.entity_type = 'meeting' AND c.entity_id = m.id AND c.action = 'import'
       WHERE m.source = ? AND m.archived_at IS NULL`,
      [source],
    ) ?? { at: null, n: 0 }
  );
}
