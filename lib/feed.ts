import { after } from "next/server";
import { db, type Group, type Location, type Meeting } from "./db";
import { feedbackUrl, TIME_ZONE, utcToLocal } from "./format";
import { cleanServiceNumber } from "./normalize";
import { listRegions } from "./regions";
import { putFeed } from "./storage";

/**
 * The group's district, from its linked District record:
 * "04" or "4" → "District 04"; "District 4" → "District 04"; "04 Harbor" → "District 04 Harbor".
 */
export function feedDistrict(record: Record<string, unknown> | null | undefined): string | undefined {
  const raw = record?.["District"];
  const text = (Array.isArray(raw) ? raw[0] : raw)?.toString().trim();
  if (!text) return undefined;
  const m = text.match(/^(?:district\s*)?(\d+)\b\s*(.*)$/i);
  return m ? `District ${m[1].padStart(2, "0")}${m[2] ? ` ${m[2]}` : ""}` : text;
}

/**
 * A group's public notes, followed by its general service lines:
 *   <notes>
 *
 *   Group ID: 000555001
 *   District 04
 * The Group ID is the nine-digit GSO service number; anything saved that isn't one is left out.
 */
export function groupNotes(group: Pick<Group, "notes" | "areaId" | "areaRecord">): string | undefined {
  const id = cleanServiceNumber(group.areaId);
  const service = [id ? `Group ID: ${id}` : null, id ? feedDistrict(group.areaRecord) : null].filter(Boolean).join("\n");
  return [group.notes?.trim(), service].filter(Boolean).join("\n\n") || undefined;
}

/** Builds the public Meeting Guide JSON feed. Never includes private contacts. */
export function buildFeed() {
  const regions = new Map(listRegions().map((r) => [r.id, r.path]));
  const locations = new Map(db.all<Location>("SELECT * FROM locations").map((l) => [l.id, l]));
  const groups = new Map(db.all<Group>("SELECT * FROM groups").map((g) => [g.id, g]));
  const meetings = db.all<Meeting>("SELECT * FROM meetings WHERE archived_at IS NULL");

  return meetings
    .map((m) => {
      const location = m.locationId ? locations.get(m.locationId) : undefined;
      const group = m.groupId ? groups.get(m.groupId) : undefined;
      const regionPath = regions.get((location ? location.regionId : m.regionId) ?? -1) ?? [];
      const entry: Record<string, unknown> = {
        name: m.name,
        slug: m.slug,
        day: m.day,
        time: m.time,
        end_time: m.endTime,
        timezone: TIME_ZONE,
        types: m.types,
        notes: m.notes,
        conference_url: m.conferenceUrl,
        conference_url_notes: m.conferenceUrlNotes,
        conference_phone: m.conferencePhone,
        conference_phone_notes: m.conferencePhoneNotes,
        location: location?.name ?? (location ? undefined : "Online Meeting"),
        location_notes: location?.notes,
        formatted_address: location?.formattedAddress ?? m.approximateAddress,
        latitude: location?.latitude ?? m.latitude,
        longitude: location?.longitude ?? m.longitude,
        regions: regionPath.length ? regionPath : undefined,
        group: group?.name,
        // The spec (github.com/code4recovery/spec) has no group_id or district field, so the GSO
        // service number and district go at the end of the group's notes, which TSML UI shows on
        // every meeting of the group and the 12 Step Meeting List plugin imports with the group.
        group_notes: group ? groupNotes(group) : undefined,
        website: m.website,
        email: m.email,
        venmo: m.venmo,
        paypal: m.paypal,
        square: m.square,
        // Where TSML UI's "Request a change" goes: the public form, filled in with this meeting.
        feedback_url: feedbackUrl(m.slug),
        // The latest change to the meeting, its location or its group, all of which the listing shows.
        // Stored in UTC; feeds give local time ("YYYY-MM-DD HH:MM:SS" in the meeting's time zone).
        updated: utcToLocal(latest(m.updatedAt, location?.updatedAt, group?.updatedAt)),
      };
      for (const key of Object.keys(entry)) if (entry[key] == null || entry[key] === "") delete entry[key];
      return entry;
    })
    .sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
}

/**
 * Publishes the feed after the current response is sent, so saves don't wait on the write.
 * Writes run one at a time, and changes made while one runs are folded into a single follow-up
 * write, so an older feed can never land after a newer one.
 */
export function schedulePublish() {
  try {
    after(runQueuedPublish);
  } catch {
    // Outside a request (scripts): publish right away.
    void runQueuedPublish();
  }
}

let running: Promise<void> | null = null;
let again = false;

async function runQueuedPublish() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await publishFeed();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Rebuilds the feed and publishes it now; failures are logged, not thrown. */
export async function publishFeed() {
  try {
    const feed = buildFeed();
    const result = await putFeed(JSON.stringify(feed));
    return { count: feed.length, ...result };
  } catch (error) {
    console.error("Feed publish failed", error);
    return { count: 0, written: [] as string[], error: String(error) };
  }
}

/** The latest of some stored times ("YYYY-MM-DD HH:MM:SS" sorts as text). */
function latest(...times: (string | null | undefined)[]) {
  return times.filter((t): t is string => !!t).reduce((a, b) => (b > a ? b : a));
}
