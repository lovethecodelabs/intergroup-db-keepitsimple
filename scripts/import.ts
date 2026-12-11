/**
 * Imports meetings from a Meeting Guide JSON feed (12 Step Meeting List, or another copy of this app).
 *
 *   npm run import -- hacoaa                       # hacoaa.org's TSML feed (HACOAA_FEED_URL to override)
 *   npm run import -- d04                          # District 04's feed (set D04_FEED_URL)
 *   npm run import -- hacoaa --dry-run             # report what would change, write nothing
 *   npm run import -- hacoaa --file meetings.json  # a downloaded copy of the feed
 *   npm run import -- d04 --url https://…          # any feed URL, under any source name
 *   npm run import -- hacoaa --archive-missing     # also archive this source's meetings gone from the feed
 *
 * Re-running is safe: meetings are matched by source and slug, editors' changes are kept, and a
 * meeting that another source already lists is added once.
 */
import fs from "node:fs";
import { SOURCES, fetchFeed, formatReport, importFeed, parseFeed } from "../lib/import-feed";
import { publishFeed } from "../lib/feed";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const source = args.find((a, i) => !a.startsWith("--") && !["--file", "--url"].includes(args[i - 1] ?? ""));

async function main() {
  if (!source) {
    console.log("Usage: npm run import -- <source> [--dry-run] [--file feed.json | --url https://…] [--archive-missing]");
    console.log("Sources:", Object.entries(SOURCES).map(([k, v]) => `${k} (${v.url ?? "no URL set"})`).join(", "));
    process.exit(1);
  }
  const file = option("--file");
  const url = option("--url") ?? SOURCES[source]?.url;
  if (!file && !url) throw new Error(`No feed for "${source}". Pass --url or --file, or set ${source.toUpperCase()}_FEED_URL.`);

  console.log(`Reading ${file ?? url} …`);
  const feed = file ? parseFeed(fs.readFileSync(file, "utf8")) : await fetchFeed(url!);
  const report = importFeed(source, feed, { dryRun: flag("--dry-run"), archiveMissing: flag("--archive-missing") });
  console.log("\n" + formatReport(report));

  if (!report.dryRun) {
    const result = await publishFeed();
    console.log(`\nFeed written with ${result.count} meetings to ${result.written.join(", ")}.`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
