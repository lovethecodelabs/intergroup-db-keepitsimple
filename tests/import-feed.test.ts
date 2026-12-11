import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { importFeed, parseFeed, type FeedMeeting } from "@/lib/import-feed";
import { saveMeeting, readMeetingForm } from "@/lib/data";
import { buildFeed } from "@/lib/feed";

const feed: FeedMeeting[] = [
  {
    name: "Harbor Lights",
    slug: "harbor-lights",
    day: 1,
    time: "19:00",
    end_time: "20:00",
    types: ["O", "D", "XYZ"],
    location: "St. Peter's Hall",
    formatted_address: "1 Harbor Blvd, San Pedro, CA 90731, USA",
    latitude: 33.74,
    longitude: -118.28,
    regions: ["San Pedro"],
    group: "Harbor Lights Group",
    group_id: 654321,
    updated: "2025-06-01 10:00:00",
  },
  {
    name: "Zoom Sobriety",
    slug: "zoom-sobriety",
    day: [2, 4],
    time: "07:00:00",
    types: ["ONL", "S"],
    attendance_option: "online",
    conference_url: "https://zoom.us/j/123",
    formatted_address: "Long Beach, CA, USA",
    region: "Long Beach",
  },
  { name: "", slug: "nameless" },
];

const userId = db.insert("users", { email: "import-test@example.org", role: "admin" }).id;

describe("feed import", () => {
  it("previews without writing", () => {
    const before = db.list("meetings").length;
    const report = importFeed("hacoaa", feed, { dryRun: true });
    expect(report.created).toEqual(["harbor-lights", "zoom-sobriety-2", "zoom-sobriety-4"]);
    expect(db.list("meetings")).toHaveLength(before);
  });

  it("imports meetings, groups, locations and regions", () => {
    const report = importFeed("hacoaa", feed);
    expect(report.created).toHaveLength(3);
    expect(report.notes["Unknown type codes dropped"]).toEqual(["harbor-lights: XYZ"]);
    expect(report.notes["Skipped: no name"]).toEqual(["row 3"]);

    const m = db.get<{ id: number; types: string[]; locationId: number; groupId: number; updatedAt: string }>(
      "SELECT * FROM meetings WHERE slug = 'harbor-lights'",
    )!;
    expect(m.types).toEqual(["D", "EN", "O"]);
    expect(db.find("locations", m.locationId)?.name).toBe("St. Peter's Hall");
    expect(db.find("groups", m.groupId)).toMatchObject({ name: "Harbor Lights Group", areaId: null, intergroupId: "hacoaa:654321" });
    // The feed's local time, stored in UTC.
    expect(m.updatedAt).toBe("2025-06-01 17:00:00");

    const online = db.get<{ locationId: number | null; approximateAddress: string; time: string; day: number }>(
      "SELECT * FROM meetings WHERE slug = 'zoom-sobriety-4'",
    )!;
    expect(online).toMatchObject({ locationId: null, approximateAddress: "Long Beach, CA, USA", time: "07:00", day: 4 });
    expect(buildFeed().map((e) => e.slug)).toEqual(expect.arrayContaining(["harbor-lights", "zoom-sobriety-2"]));
  });

  it("re-imports without duplicates and applies feed changes", () => {
    const changed = [{ ...feed[0], time: "19:30" }, feed[1]];
    const report = importFeed("hacoaa", changed);
    expect(report.created).toEqual([]);
    expect(report.updated).toEqual(["harbor-lights: time"]);
    expect(report.unchanged).toBe(2);
  });

  it("leaves a meeting alone once an editor has changed it here", async () => {
    const m = db.get<{ id: number }>("SELECT id FROM meetings WHERE slug = 'harbor-lights'")!;
    const form = new FormData();
    for (const [k, v] of Object.entries({ name: "Harbor Lights", day: "1", time: "18:00", duration: "60", attendance: "online", approximateAddress: "San Pedro, CA, USA", regionId: String(db.list("regions")[0].id), conferenceUrl: "https://zoom.us/j/9" })) form.set(k, v);
    form.append("types", "O");
    form.append("types", "EN");
    await saveMeeting(m.id, readMeetingForm(form, userId, m.id), userId);

    const report = importFeed("hacoaa", [{ ...feed[0], time: "21:00" }, feed[1]]);
    expect(report.editedHere).toHaveLength(1);
    expect(db.find("meetings", m.id)?.time).toBe("18:00");
  });

  it("doesn't add a meeting another source already lists", () => {
    const report = importFeed("d04", [{ ...feed[1], slug: "district-zoom", day: 2 }]);
    expect(report.created).toEqual([]);
    expect(report.duplicates[0]).toContain("zoom-sobriety-2");
  });

  it("archives meetings gone from the feed only when asked", () => {
    expect(importFeed("hacoaa", [feed[0]]).archived).toEqual([]);
    const report = importFeed("hacoaa", [feed[0]], { archiveMissing: true });
    expect(report.archived.sort()).toEqual(["zoom-sobriety-2", "zoom-sobriety-4"]);
    // Back in the feed: restored.
    expect(importFeed("hacoaa", feed).updated.join()).toContain("archivedAt");
  });

  it("parses the sample TSML feed", () => {
    const sample = parseFeed(fs.readFileSync("tests/fixtures/tsml-sample.json", "utf8"));
    const report = importFeed("sample", sample, { dryRun: true });
    expect(report.created.length).toBe(sample.length);
  });
});
