import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Every test run gets a throwaway database and feed file, and talks to no outside service:
// geocoding is off, and without these keys email prints to the console and the feed stays local.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "intergroup-db-test-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");
process.env.LOCAL_FEED_PATH = path.join(dir, "meetings.json");
process.env.GEOCODER_URL = "off";
for (const key of [
  "FEED_PATH",
  "FEED_COPIES",
  "DISTRICT_CSV",
  "DISTRICT_JSON_URL",
  "RESEND_API_KEY",
  "TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET_KEY",
  "AIRTABLE_TOKEN",
]) {
  delete process.env[key];
}

// tests/area.test.ts was written for three districts; the app's default is District 04 alone.
process.env.AREA_DISTRICTS = "04,40,17";
