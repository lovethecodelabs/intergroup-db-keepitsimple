import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { applyGroupMap, exportGroupMap, groupIdStats } from "@/lib/group-map";
import { storeAreaRecords } from "@/lib/area";
import { buildFeed, feedDistrict, groupNotes } from "@/lib/feed";

const early = db.insert("groups", { name: "Early Birds", intergroupId: "hacoaa:201" });
const noon = db.insert("groups", { name: "Noon Hybrid Group", intergroupId: "hacoaa:202" });
db.insert("groups", { name: "Third Step", intergroupId: "hacoaa:203" });
db.insert("groups", { name: "Made Here" });
storeAreaRecords([
  { id: "r1", fields: { "Group ID": "000111111", "Group Name": "Early Birds", "Group City": "San Pedro", District: "04", "Group Status": "Active" } },
  { id: "r2", fields: { "Group ID": "000222222", "Group Name": "Someone Else", District: "04", "Group Status": "Active" } },
]);

describe("group map", () => {
  it("exports the source's groups with name-matched suggestions", () => {
    const result = exportGroupMap("hacoaa");
    expect(result.groups).toBe(3);
    expect(result.suggested).toBe(1);
    const lines = result.csv.trim().split("\n");
    expect(lines[0]).toBe("WordPress ID,Group Name,Group ID,Match,Meetings");
    expect(lines[1]).toBe('201,Early Birds,000111111,"name matches D04: Early Birds, San Pedro",0');
    expect(lines[2]).toBe("202,Noon Hybrid Group,,,0");
  });

  it("previews, then applies, linking District records", () => {
    const csv = "WordPress ID,Group Name,Group ID\n201,Early Birds,111111\nhacoaa:202,Noon,333\n999,Nobody,444\n203.0,Bad,12-34\n";
    const preview = applyGroupMap(csv, { dryRun: true });
    expect(preview.set).toHaveLength(2);
    expect(db.find("groups", early.id)?.areaId).toBeNull();

    const report = applyGroupMap(csv);
    expect(report.set).toEqual(["Early Birds → 000111111 (Early Birds)", "Noon Hybrid Group → 000000333"]);
    expect(report.linked).toBe(1);
    expect(report.notFound).toHaveLength(1);
    expect(report.invalid).toEqual(['row 5: "12-34" for Third Step (digits only, up to 9)']);
    expect(db.find("groups", early.id)).toMatchObject({ areaId: "000111111", areaRecord: { "Group City": "San Pedro" } });
    expect(db.find("groups", noon.id)?.areaId).toBe("000000333");
    expect(db.list("changes").some((c) => c.entityType === "group" && c.entityId === early.id && c.diff?.areaId)).toBe(true);
  });

  it("refuses a number another group has, and leaves blanks alone unless asked", () => {
    const taken = applyGroupMap("WP ID,GSO #\n202,000111111\n");
    expect(taken.taken).toHaveLength(1);
    expect(applyGroupMap("WP ID,GSO #\n202,\n").cleared).toEqual([]);
    expect(applyGroupMap("WP ID,GSO #\n202,\n", { clearBlank: true }).cleared).toEqual(["Noon Hybrid Group"]);
  });

  it("accepts any header that mentions WordPress", () => {
    const r = applyGroupMap('"Group ID","id from wordpress"\n"000111111","201"\n', { dryRun: true });
    expect(r.unchanged).toBe(1);
  });

  it("tells TSML's group_id apart from the Group ID service number column", () => {
    expect(applyGroupMap("group_id,Group ID\n201,000111111\n", { dryRun: true }).unchanged).toBe(1);
    expect(applyGroupMap("Group ID,group_id\n000111111,201\n", { dryRun: true }).unchanged).toBe(1);
    expect(applyGroupMap("GSO #,group_id\n000111111,201\n", { dryRun: true }).unchanged).toBe(1);
  });

  it("maps meeting ids through the feed: joins, creates and names groups", async () => {
    const { importFeed } = await import("@/lib/import-feed");
    const feed = [
      { id: 9001, name: "Sunrise", slug: "sunrise", day: 1, time: "06:00", formatted_address: "1 A St, San Pedro, CA 90731, USA" },
      { id: 9002, name: "Sunrise Weekend", slug: "sunrise-weekend", day: [0, 6], time: "07:00", formatted_address: "1 A St, San Pedro, CA 90731, USA" },
      { id: 9003, name: "Lunch Bunch", slug: "lunch-bunch", day: 3, time: "12:00", formatted_address: "2 B St, Wilmington, CA 90744, USA" },
      { id: 9004, name: "Not Imported", slug: "not-imported", day: 4, time: "12:00" },
    ];
    importFeed("hacoaa", feed.slice(0, 3));
    const csv = '"Group ID","id from wordpress"\n"000222222","9001"\n"000222222","9002"\n"000333333","9003"\n"000444444","9004"\n"000555555","123456"\n';

    const preview = applyGroupMap(csv, { feed, dryRun: true });
    expect(preview.groupsCreated).toEqual(["Someone Else (000222222)", "Lunch Bunch (000333333), not in the District list"]);
    expect(preview.joined).toHaveLength(4); // sunrise, sunrise-weekend-0, -6, lunch-bunch
    expect(preview.notImported).toHaveLength(1);
    expect(preview.notFound).toHaveLength(1);
    expect(db.get("SELECT id FROM groups WHERE area_id = '000222222'")).toBeUndefined();

    applyGroupMap(csv, { feed });
    const someone = db.get<{ id: number }>("SELECT id FROM groups WHERE area_id = '000222222'")!;
    const inIt = db.all<{ slug: string }>("SELECT slug FROM meetings WHERE group_id = ? ORDER BY slug", [someone.id]).map((m) => m.slug);
    expect(inIt).toEqual(["sunrise", "sunrise-weekend-0", "sunrise-weekend-6"]);

    // Re-importing the feed (which has no groups) keeps them, and mapping again changes nothing.
    importFeed("hacoaa", feed.slice(0, 3));
    expect(db.find("meetings", db.get<{ id: number }>("SELECT id FROM meetings WHERE slug = 'sunrise'")!.id)?.groupId).toBe(someone.id);
    const again = applyGroupMap(csv, { feed });
    expect([again.joined.length, again.groupsCreated.length, again.unchanged]).toEqual([0, 0, 4]);
  });

  it("publishes the Group ID and district in group_notes, the spec's field", () => {
    const entry = buildFeed().find((e) => e.slug === "sunrise")!;
    expect(entry).toMatchObject({ group: "Someone Else", group_notes: "Group ID: 000222222\nDistrict 04" });
    expect(entry).not.toHaveProperty("group_id");
    expect(entry).not.toHaveProperty("district");
    // Not in the District list: the number alone. Own notes first.
    expect(groupNotes({ notes: "Meets in the back room.", areaId: "000333333", areaRecord: null })).toBe("Meets in the back room.\n\nGroup ID: 000333333");
    expect(groupNotes({ notes: null, areaId: null, areaRecord: { District: "04" } })).toBeUndefined();
    expect([feedDistrict({ District: "4" }), feedDistrict({ District: "District 4" }), feedDistrict({ District: "04 Harbor" }), feedDistrict({})]).toEqual([
      "District 04",
      "District 04",
      "District 04 Harbor",
      undefined,
    ]);
  });

  it("totals how many of a source's meetings have a Group ID", () => {
    const stats = groupIdStats("hacoaa");
    // sunrise + sunrise-weekend-0/-6 (000222222, linked) and lunch-bunch (000333333, not in D04)
    expect(stats).toMatchObject({ meetings: 4, withGroupId: 4, groupsWithId: 2, linked: 1 });
    expect(stats.unmapped).toEqual([]);
  });

  it("explains a CSV without the right columns", () => {
    expect(() => applyGroupMap("Name,City\nA,B\n")).toThrow(/WordPress ID column/);
  });
});
