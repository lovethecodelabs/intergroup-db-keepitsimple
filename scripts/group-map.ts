/**
 * Maps hacoaa.org groups (by WordPress ID) to GSO service numbers.
 *
 *   npm run groups:export                      # writes hacoaa-group-map.csv to fill in
 *   npm run groups:export -- my-file.csv
 *   npm run groups:map -- hacoaa-group-map.csv --dry-run   # preview
 *   npm run groups:map -- hacoaa-group-map.csv             # apply
 *
 * The WordPress IDs can be group ids (TSML group_id) or meeting ids (TSML id). Meeting ids are
 * looked up in the source's feed, fetched from its URL (HACOAA_FEED_URL), or --feed meetings.json.
 *
 * Options: --source <name> (default hacoaa), --feed <file.json> | --no-feed,
 *          --clear-blank (a blank service number clears a group's).
 * Run as the app's user: sudo -u lslwork npm run groups:map -- …
 */
import fs from "node:fs";
import { applyGroupMap, exportGroupMap, formatGroupMapReport } from "../lib/group-map";
import { SOURCES, fetchFeed, parseFeed, type FeedMeeting } from "../lib/import-feed";
import { publishFeed } from "../lib/feed";

const [command, ...args] = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const source = option("--source") ?? "hacoaa";
const file = args.find((a, i) => !a.startsWith("--") && !["--source", "--feed"].includes(args[i - 1] ?? ""));

/** The source's feed, for turning meeting ids into meetings. */
async function loadFeed(): Promise<FeedMeeting[] | undefined> {
  if (args.includes("--no-feed")) return undefined;
  const feedFile = option("--feed");
  if (feedFile) return parseFeed(fs.readFileSync(feedFile, "utf8"));
  const url = SOURCES[source]?.url;
  if (!url) return undefined;
  try {
    console.log(`Reading ${url} (for meeting ids) …`);
    return await fetchFeed(url);
  } catch (error) {
    console.log(`Couldn't read the feed (${error instanceof Error ? error.message : error}); only group ids will match.`);
    return undefined;
  }
}

if (command === "export") {
  const out = file ?? `${source}-group-map.csv`;
  const result = exportGroupMap(source);
  fs.writeFileSync(out, result.csv);
  console.log(`Wrote ${out}: ${result.groups} ${source} groups, ${result.alreadySet} with a service number already, ${result.suggested} suggested from District 04 by name.`);
  console.log(`Check the Group ID column (suggestions are name matches: confirm them), fill in the rest, then:`);
  console.log(`  npm run groups:map -- ${out} --dry-run`);
} else if (command === "map") {
  if (!file) {
    console.log("Usage: npm run groups:map -- <file.csv> [--dry-run] [--feed meetings.json | --no-feed] [--clear-blank] [--source hacoaa]");
    process.exit(1);
  }
  loadFeed()
    .then(async (feed) => {
      const report = applyGroupMap(fs.readFileSync(file, "utf8"), {
        source,
        feed,
        dryRun: args.includes("--dry-run"),
        clearBlank: args.includes("--clear-blank"),
      });
      console.log(formatGroupMapReport(report));
      if (!report.dryRun) {
        // Group IDs are published in group_notes: rewrite the public feed now.
        const result = await publishFeed();
        console.log(`\nFeed written with ${result.count} meetings to ${result.written.join(", ")}.`);
      }
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
} else {
  console.log("Usage: npm run groups:export [-- file.csv]  |  npm run groups:map -- <file.csv> [--dry-run]");
  process.exit(1);
}
