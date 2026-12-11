/**
 * Imports District 04's group records now (the server also does it daily when a source is set).
 *
 *   npm run sync:district                     # from DISTRICT_CSV, DISTRICT_JSON_URL or Airtable
 *   npm run sync:district -- d04-groups.csv   # from a CSV file
 */
import fs from "node:fs";
import { AREA_DISTRICTS, areaConfigured, readAreaCsv, storeAreaRecords, syncArea } from "../lib/area";
import { publishFeed } from "../lib/feed";

async function main() {
  const file = process.argv[2];
  const result = file ? storeAreaRecords(readAreaCsv(fs.readFileSync(file, "utf8"))) : await syncArea();
  if (!result) {
    if (!areaConfigured()) console.log("No district source: set DISTRICT_CSV, DISTRICT_JSON_URL or AIRTABLE_TOKEN + AIRTABLE_BASE_ID, or pass a CSV file.");
    process.exit(1);
  }
  console.log(`District ${AREA_DISTRICTS.join(", ")}: imported ${result.imported} groups; ${result.linked} of ours are linked by service number.`);
  // Linked groups publish their district in group_notes: rewrite the public feed.
  const feed = await publishFeed();
  console.log(`Feed written with ${feed.count} meetings.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
