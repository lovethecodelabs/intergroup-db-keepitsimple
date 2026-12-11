"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { SOURCES, fetchFeed, formatReport, importFeed, parseFeed } from "@/lib/import-feed";
import { publishFeed } from "@/lib/feed";
import { AREA_DISTRICTS, areaConfigured, readAreaCsv, storeAreaRecords, syncArea } from "@/lib/area";
import { logChange } from "@/lib/history";

export type ImportState = { report?: string; error?: string; ok?: boolean };

const MAX_UPLOAD = 20 * 1024 * 1024;

/** Previews or runs a meeting import from a source's URL, a URL typed in, or an uploaded feed file. */
export async function importAction(_: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireAdmin();
  const source = String(form.get("source") ?? "").trim().toLowerCase();
  if (!/^[a-z0-9-]{1,30}$/.test(source)) return { error: "Choose a source (letters, numbers and hyphens)." };
  const dryRun = form.get("mode") !== "import";
  const file = form.get("file");
  const url = String(form.get("url") ?? "").trim() || SOURCES[source]?.url;
  try {
    let feed;
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_UPLOAD) return { error: "That file is over 20 MB." };
      feed = parseFeed(await file.text());
    } else if (url) {
      if (!/^https?:\/\//i.test(url)) return { error: "Enter an http(s) address." };
      feed = await fetchFeed(url);
    } else {
      return { error: `No feed address for "${source}". Enter one, upload a file, or set ${source.toUpperCase()}_FEED_URL.` };
    }
    const report = importFeed(source, feed, { dryRun, archiveMissing: form.get("archiveMissing") === "on" });
    if (!dryRun) {
      // One history entry for the run, under the admin who ran it.
      logChange({ userId: user.id, entityType: "user", entityId: user.id, action: `import ${source}`, diff: { created: [0, report.created.length], updated: [0, report.updated.length] } });
      await publishFeed();
      revalidatePath("/", "layout");
    }
    return { report: formatReport(report), ok: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Imports District 04 group records from an uploaded CSV, or from the configured source. */
export async function districtAction(_: ImportState, form: FormData): Promise<ImportState> {
  await requireAdmin();
  const file = form.get("file");
  try {
    const result =
      file instanceof File && file.size > 0
        ? storeAreaRecords(readAreaCsv(await file.text()))
        : areaConfigured()
          ? await syncArea()
          : null;
    if (!result) return { error: "Upload a CSV, or set DISTRICT_CSV, DISTRICT_JSON_URL or Airtable keys." };
    revalidatePath("/groups");
    return { ok: true, report: `District ${AREA_DISTRICTS.join(", ")}: ${result.imported} groups imported; ${result.linked} of ours linked by service number.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
