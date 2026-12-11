import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { SOURCES, lastImport } from "@/lib/import-feed";
import { AREA_DISTRICTS, lastAreaSync } from "@/lib/area";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { Panel } from "@/components/panel";
import { DistrictImportForm, MeetingImportForm } from "./import-forms";

// Admin pages read the session and live data on every request.
export const instant = false;

export const metadata: Metadata = { title: "Imports" };

export default async function ImportsPage() {
  await requireAdmin();
  // Built-in sources, plus any other source name already in the database.
  const names = new Set([
    ...Object.keys(SOURCES),
    ...db.all<{ source: string }>("SELECT DISTINCT source FROM meetings WHERE source IS NOT NULL").map((r) => r.source),
  ]);
  const sources = [...names].map((name) => ({ name, label: SOURCES[name]?.label ?? name, url: SOURCES[name]?.url ?? null, ...lastImport(name) }));
  const districtCount = db.get<{ n: number }>("SELECT count(*) AS n FROM area_groups")!.n;
  const lastSync = lastAreaSync();

  return (
    <div className="space-y-6">
      <h1>Imports</h1>
      <p className="text-sm text-stone-600">
        Bring in meetings from a Meeting Guide feed: hacoaa.org&apos;s 12 Step Meeting List, District 04&apos;s, or any other.
        Preview first. Importing again is safe: meetings are matched by their slug in the source, anything an editor has changed
        here is left alone, and a meeting another source already lists is added once.
      </p>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Feed</th>
              <th>Active meetings</th>
              <th>Last import</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.name}>
                <td className="font-semibold">{s.label} <span className="font-mono text-xs text-stone-500">{s.name}</span></td>
                <td className="max-w-xs truncate font-mono text-xs">{s.url ?? <span className="font-sans text-stone-400">not set</span>}</td>
                <td>{s.n}</td>
                <td className="text-stone-600">{formatDateTime(s.at) || "never"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Panel title="Import meetings">
        <MeetingImportForm sources={sources.map(({ name, label, url }) => ({ name, label, url }))} />
      </Panel>

      <Panel
        title={`District ${AREA_DISTRICTS.join(", ")} group records`}
        footer={`${districtCount} groups on file${lastSync ? `, last imported ${formatDateTime(lastSync)}` : ""}. Columns are matched loosely: Service Number / GSO # / Group ID, Group Name, City, District, Status.`}
      >
        <p className="mb-3 text-sm text-stone-600">
          Used for the GSO service number field on each group. Upload the district&apos;s group list as a CSV, or leave it empty to
          re-read the configured source (DISTRICT_CSV, DISTRICT_JSON_URL or Airtable).
        </p>
        <DistrictImportForm />
      </Panel>
    </div>
  );
}
