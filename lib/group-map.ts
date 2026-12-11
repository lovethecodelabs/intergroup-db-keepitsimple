/**
 * Maps groups imported from a TSML feed (hacoaa.org) to their GSO service numbers, by WordPress ID.
 *
 * The importer keeps each group's WordPress post id as `hacoaa:<id>` (groups.intergroup_id), since
 * TSML's group_id isn't a service number. This fills in groups.area_id from a CSV of
 * WordPress ID → service number, and links each group to its District record when there is one.
 *
 *   exportGroupMap()  a CSV of the source's groups to fill in, with suggestions from District 04
 *   applyGroupMap()   reads a filled-in CSV (or any CSV with both columns, e.g. a D04 export
 *                     that has a WordPress ID column) and sets the service numbers
 */
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { db, type AreaGroup, type Group, type Meeting } from "./db";
import { diff, logChange } from "./history";
import { nowSql } from "./format";
import { cleanServiceNumber, groupKey } from "./normalize";

/**
 * Column names accepted for each field (compared ignoring case, spaces and punctuation). TSML's own
 * "group_id" isn't in the list: it reads the same as "Group ID", the service number column, so it's
 * only used when it's spelled exactly that way and another column holds the service number.
 */
const WORDPRESS_ID = ["WordPress ID", "WP ID", "WordPress Group ID", "WP Group ID", "Post ID", "WP Post ID", "TSML ID", "Intergroup ID"];
const SERVICE_NUMBER = ["Group ID", "Service Number", "GSO Number", "GSO #", "GSO ID", "Group Number", "Service #"];

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, "");
const findColumn = (headers: string[], names: string[]) => {
  const wanted = names.map(key);
  return headers.find((h) => wanted.includes(key(h)));
};

/** The WordPress ID in a cell: "123", "hacoaa:123" or "123.0" (from a spreadsheet) → "123". */
function wordpressId(value: unknown, source: string) {
  const text = String(value ?? "").trim().replace(new RegExp(`^${source}:`, "i"), "").replace(/\.0+$/, "");
  return /^\d+$/.test(text) ? text : null;
}

const groupsFrom = (source: string) =>
  db.all<Group>("SELECT * FROM groups WHERE intergroup_id LIKE ? ORDER BY name", [`${source}:%`]);

/**
 * The source's groups as a CSV to fill in: WordPress ID, name, the service number set now, and a
 * suggestion from the District records when exactly one has the same name.
 */
export function exportGroupMap(source = "hacoaa") {
  const byName = new Map<string, AreaGroup[]>();
  for (const a of db.all<AreaGroup>("SELECT * FROM area_groups")) {
    const k = groupKey(a.name);
    byName.set(k, [...(byName.get(k) ?? []), a]);
  }
  const counts = new Map(
    db
      .all<{ groupId: number; n: number }>("SELECT group_id, count(*) AS n FROM meetings WHERE archived_at IS NULL GROUP BY group_id")
      .map((r) => [r.groupId, Number(r.n)]),
  );
  const rows = groupsFrom(source).map((g) => {
    const matches = g.areaId ? [] : (byName.get(groupKey(g.name)) ?? []);
    const suggestion = matches.length === 1 ? matches[0] : undefined;
    return {
      "WordPress ID": g.intergroupId!.slice(source.length + 1),
      "Group Name": g.name,
      // Filled in when it's already set, or suggested by an exact name match: check before applying.
      "Group ID": g.areaId ?? suggestion?.serviceNumber ?? "",
      Match: g.areaId ? "already set" : suggestion ? `name matches D04: ${suggestion.name}${suggestion.city ? `, ${suggestion.city}` : ""}` : matches.length > 1 ? `${matches.length} D04 groups with this name` : "",
      Meetings: counts.get(g.id) ?? 0,
    };
  });
  return {
    csv: stringify(rows, { header: true, columns: ["WordPress ID", "Group Name", "Group ID", "Match", "Meetings"] }),
    groups: rows.length,
    suggested: rows.filter((r) => r.Match.startsWith("name matches")).length,
    alreadySet: rows.filter((r) => r.Match === "already set").length,
  };
}

export type GroupMapReport = {
  dryRun: boolean;
  rows: number;
  set: string[];
  unchanged: number;
  cleared: string[];
  /** Meetings put in a group (an existing one with that number, or a new one). */
  joined: string[];
  groupsCreated: string[];
  notFound: string[];
  notImported: string[];
  invalid: string[];
  taken: string[];
  conflicts: string[];
  linked: number;
  noDistrictRecord: string[];
};

/** The bits of a feed this needs: each meeting's WordPress id and slug. */
export type FeedIndex = { id?: unknown; slug?: unknown }[];

/**
 * Sets service numbers from a CSV with a WordPress ID column and a service number column.
 *
 * The WordPress ID can be a group's (TSML group_id) or a meeting's (TSML id). For a meeting id, pass
 * the source's feed: the meeting is found by its slug, and the number goes to its group. If another
 * group already has the number, the meeting joins that group; if the meeting has no group, one is
 * made, named after its District record (or the meeting). Several meetings with the same number end
 * up in one group.
 *
 * A blank service number leaves things as they are, unless clearBlank (groups only). Runs in one
 * transaction; dryRun rolls it back.
 */
export function applyGroupMap(
  text: string,
  options: { source?: string; dryRun?: boolean; clearBlank?: boolean; userId?: number | null; feed?: FeedIndex } = {},
) {
  const source = options.source ?? "hacoaa";
  const userId = options.userId ?? null;
  const records = parse(text, { columns: true, skip_empty_lines: true, bom: true, trim: true }) as Record<string, string>[];
  const headers = records.length ? Object.keys(records[0]) : [];
  // WordPress column first, by its stronger names (or any header mentioning WordPress, like
  // "id from wordpress"); then the service number from the other columns; TSML's "group_id" last.
  let idColumn = findColumn(headers, WORDPRESS_ID) ?? headers.find((h) => key(h).includes("wordpress"));
  const numberColumn = findColumn(headers.filter((h) => h !== idColumn && h !== "group_id"), SERVICE_NUMBER);
  idColumn ??= headers.find((h) => h === "group_id" && h !== numberColumn);
  if (!idColumn || !numberColumn) {
    throw new Error(
      `The CSV needs a WordPress ID column (${WORDPRESS_ID.slice(0, 3).join(", ")} …) and a service number column (${SERVICE_NUMBER.slice(0, 3).join(", ")} …). Found: ${headers.join(", ") || "no header row"}.`,
    );
  }

  const report: GroupMapReport = {
    dryRun: Boolean(options.dryRun),
    rows: records.length,
    set: [],
    unchanged: 0,
    cleared: [],
    joined: [],
    groupsCreated: [],
    notFound: [],
    notImported: [],
    invalid: [],
    taken: [],
    conflicts: [],
    linked: 0,
    noDistrictRecord: [],
  };

  /** WordPress meeting id → slug, from the feed. */
  const slugById = new Map<string, string>();
  for (const m of options.feed ?? []) {
    const id = m.id == null ? "" : String(m.id);
    if (/^\d+$/.test(id) && typeof m.slug === "string" && m.slug) slugById.set(id, m.slug);
  }

  const areaFor = (number: string) => db.find("area_groups", number, "service_number");
  const groupWith = (number: string) => db.get<Group>("SELECT * FROM groups WHERE area_id = ?", [number]);

  /** Gives a group a number (or clears it), linking its District record. */
  const setNumber = (group: Group, number: string | null) => {
    const area = number ? areaFor(number) : undefined;
    db.update("groups", group.id, { areaId: number, areaRecord: area?.record ?? null, areaSyncedAt: area?.syncedAt ?? null, updatedAt: nowSql() });
    logChange({ userId, entityType: "group", entityId: group.id, action: "update", diff: diff(group, { areaId: number }) });
    group.areaId = number;
    if (!number) return report.cleared.push(group.name);
    report.set.push(`${group.name} → ${number}${area ? ` (${area.name})` : ""}`);
    if (area) report.linked++;
    else report.noDistrictRecord.push(`${group.name} → ${number}`);
  };

  /** A new group for this number: the District record's name, else the meeting's, kept unique. */
  const createGroup = (number: string, meetingName: string) => {
    const area = areaFor(number);
    const base = area?.name ?? meetingName;
    const taken = (name: string) => db.all<Group>("SELECT name FROM groups").some((g) => groupKey(g.name) === groupKey(name));
    let name = base;
    if (taken(name)) name = `${base} (${number})`;
    for (let i = 2; taken(name); i++) name = `${base} (${number}) ${i}`;
    const group = db.insert("groups", { name, areaId: number, areaRecord: area?.record ?? null, areaSyncedAt: area?.syncedAt ?? null });
    logChange({ userId, entityType: "group", entityId: group.id, action: "create", diff: diff(null, { name, areaId: number }) });
    report.groupsCreated.push(`${name} (${number})${area ? "" : ", not in the District list"}`);
    if (area) report.linked++;
    return group;
  };

  const joinGroup = (meeting: Meeting, group: Group) => {
    db.update("meetings", meeting.id, { groupId: group.id, updatedAt: nowSql() });
    logChange({ userId, entityType: "meeting", entityId: meeting.id, action: "update", diff: { groupId: [meeting.groupId, group.id] } });
    report.joined.push(`${meeting.slug} → ${group.name}`);
    meeting.groupId = group.id;
  };

  class Rollback extends Error {}
  try {
    db.transaction(() => {
      const groups = new Map(groupsFrom(source).map((g) => [g.intergroupId!.slice(source.length + 1), g]));
      for (const [i, row] of records.entries()) {
        const line = `row ${i + 2}`;
        const wpId = wordpressId(row[idColumn], source);
        if (!wpId) {
          if (String(row[idColumn] ?? "").trim()) report.invalid.push(`${line}: WordPress ID "${row[idColumn]}"`);
          continue;
        }
        const raw = String(row[numberColumn] ?? "").trim();
        const number = cleanServiceNumber(raw);
        const group = groups.get(wpId);
        if (number === undefined) {
          const what = group?.name ?? (slugById.has(wpId) ? `meeting ${slugById.get(wpId)}` : `WordPress ID ${wpId}`);
          report.invalid.push(`${line}: "${raw}" for ${what} (digits only, up to 9)`);
          continue;
        }

        // A group's WordPress id.
        if (group) {
          if (number === null && !options.clearBlank) continue;
          if (number === group.areaId) {
            report.unchanged++;
            continue;
          }
          const other = number ? groupWith(number) : undefined;
          if (other && other.id !== group.id) {
            report.taken.push(`${line}: ${number} for ${group.name} is already on ${other.name}`);
            continue;
          }
          setNumber(group, number);
          continue;
        }

        // A meeting's WordPress id, found through the feed.
        const slug = slugById.get(wpId);
        if (!slug) {
          report.notFound.push(
            `${line}: ${wpId} is no ${source} group${options.feed ? ", and no meeting in the feed" : " (if it's a meeting id, the feed is needed: see --feed)"}`,
          );
          continue;
        }
        if (number === null) continue;
        // A meeting on several days was imported as slug-0 … slug-6.
        const meetings = db.all<Meeting>(
          `SELECT * FROM meetings WHERE source = ? AND (source_id = ? OR source_id IN (${[0, 1, 2, 3, 4, 5, 6].map(() => "?").join(", ")}))`,
          [source, slug, ...[0, 1, 2, 3, 4, 5, 6].map((d) => `${slug}-${d}`)],
        );
        if (!meetings.length) {
          report.notImported.push(`${line}: meeting ${wpId} (${slug}) is in the feed but not imported here`);
          continue;
        }
        for (const meeting of meetings) {
          const current = meeting.groupId ? (db.find("groups", meeting.groupId) as Group | undefined) : undefined;
          const holder = groupWith(number);
          if (current?.areaId === number) {
            report.unchanged++;
          } else if (current?.areaId) {
            report.conflicts.push(`${line}: ${meeting.slug} is in ${current.name} (${current.areaId}), not ${number}: left as is`);
          } else if (holder) {
            joinGroup(meeting, holder);
          } else if (current) {
            setNumber(current, number);
          } else {
            joinGroup(meeting, createGroup(number, meeting.name));
          }
        }
      }
      if (options.dryRun) throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return report;
}

export function formatGroupMapReport(r: GroupMapReport) {
  const lines = [
    `${r.dryRun ? "Preview" : "Done"}: ${r.rows} rows. ${r.set.length} groups given a number, ${r.groupsCreated.length} groups made, ${r.joined.length} meetings put in a group; ${r.linked} linked to a District record; ${r.unchanged} already right${r.cleared.length ? `, ${r.cleared.length} cleared` : ""}.`,
  ];
  const section = (title: string, items: string[]) => {
    if (items.length) lines.push("", `## ${title} (${items.length})`, ...items.map((i) => `  - ${i}`));
  };
  section("Groups made", r.groupsCreated);
  section("Meetings put in a group", r.joined);
  section("Groups given a number", r.set);
  section("Cleared", r.cleared);
  section("Not in the District list (number set, no record to link)", r.noDistrictRecord);
  section("Refused: number already on another group", r.taken);
  section("Refused: not a valid service number or WordPress ID", r.invalid);
  section("Left alone: meeting already in a group with another number", r.conflicts);
  section("In the feed but not imported here (run npm run import -- hacoaa)", r.notImported);
  section("Not found", r.notFound);
  return lines.join("\n");
}

export type GroupIdStats = {
  meetings: number;
  /** Active meetings from the source whose group has a GSO service number (published in group_notes). */
  withGroupId: number;
  groups: number;
  groupsWithId: number;
  /** Groups with a number that's in the District list (their record shows on the group page). */
  linked: number;
  /** Active meetings from the source with no Group ID yet: no group, or a group without a number. */
  unmapped: { id: number; slug: string; name: string; day: number | null; time: string | null; group: string | null }[];
};

/** How far a source's meetings are mapped to GSO service numbers. */
export function groupIdStats(source: string, limit = 100): GroupIdStats {
  const n = (sql: string) => Number(db.get<{ n: number }>(sql, [source])?.n ?? 0);
  const active = "FROM meetings m LEFT JOIN groups g ON g.id = m.group_id WHERE m.source = ? AND m.archived_at IS NULL";
  return {
    meetings: n(`SELECT count(*) AS n ${active}`),
    withGroupId: n(`SELECT count(*) AS n ${active} AND g.area_id IS NOT NULL`),
    groups: n(`SELECT count(DISTINCT g.id) AS n ${active} AND g.id IS NOT NULL`),
    groupsWithId: n(`SELECT count(DISTINCT g.id) AS n ${active} AND g.area_id IS NOT NULL`),
    linked: n(`SELECT count(DISTINCT g.id) AS n ${active} AND g.area_record IS NOT NULL`),
    unmapped: db.all(
      `SELECT m.id, m.slug, m.name, m.day, m.time, g.name AS "group" ${active} AND g.area_id IS NULL
       ORDER BY m.name, m.day, m.time LIMIT ${Math.max(1, Math.floor(limit))}`,
      [source],
    ),
  };
}
