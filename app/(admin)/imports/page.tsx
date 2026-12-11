import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth";
import { SOURCES, lastImport } from "@/lib/import-feed";
import { AREA_DISTRICTS, lastAreaSync } from "@/lib/area";
import { db } from "@/lib/db";
import { dayName, formatDateTime, formatTime, withBase } from "@/lib/format";
import { Panel } from "@/components/panel";
import { groupIdStats } from "@/lib/group-map";
import { DistrictImportForm, GroupMapForm, MeetingImportForm } from "./import-forms";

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
  const sources = [...names].map((name) => ({
    name,
    label: SOURCES[name]?.label ?? name,
    url: SOURCES[name]?.url ?? null,
    ...lastImport(name),
    ids: groupIdStats(name, 0),
  }));
  const hacoaa = groupIdStats("hacoaa", 200);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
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
              <th title="Meetings whose group has a GSO service number, published in the group notes">With Group ID</th>
              <th title="Groups these meetings are in that have a service number">Groups with ID</th>
              <th title="Groups whose number is in the District list">Linked to D04</th>
              <th>Last import</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.name}>
                <td className="font-semibold">{s.label} <span className="font-mono text-xs text-stone-500">{s.name}</span></td>
                <td className="max-w-xs truncate font-mono text-xs">{s.url ?? <span className="font-sans text-stone-400">not set</span>}</td>
                <td>{s.n}</td>
                <td>
                  {s.ids.withGroupId} <span className="text-stone-500">/ {s.ids.meetings} ({pct(s.ids.withGroupId, s.ids.meetings)})</span>
                </td>
                <td>
                  {s.ids.groupsWithId} <span className="text-stone-500">/ {s.ids.groups}</span>
                </td>
                <td>{s.ids.linked}</td>
                <td className="text-stone-600">{formatDateTime(s.at) || "never"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Panel
        title="Group IDs for hacoaa.org meetings"
        footer={`${hacoaa.withGroupId} of ${hacoaa.meetings} meetings have a Group ID (${pct(hacoaa.withGroupId, hacoaa.meetings)}), in ${hacoaa.groupsWithId} ${hacoaa.groupsWithId === 1 ? "group" : "groups"}; ${hacoaa.linked} linked to a District record.`}
      >
        <p className="mb-3 text-sm text-stone-600">
          Each group&apos;s GSO service number is published at the end of its group notes (&quot;Group ID: 000123456&quot;, then
          its district), which TSML UI shows on the meeting page. Upload a CSV of Group ID and WordPress ID (a group&apos;s or a meeting&apos;s) to set
          them. Meetings with the same number end up in one group, and a meeting without a group gets one, named after its
          District record.{" "}
          <a className="underline" href={withBase("/imports/group-map.csv?source=hacoaa")}>
            Download the current groups as a CSV
          </a>{" "}
          to fill in.
        </p>
        <GroupMapForm source="hacoaa" />
        {hacoaa.unmapped.length > 0 && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-semibold">
              Meetings without a Group ID ({hacoaa.meetings - hacoaa.withGroupId}
              {hacoaa.meetings - hacoaa.withGroupId > hacoaa.unmapped.length ? `, first ${hacoaa.unmapped.length}` : ""})
            </summary>
            <table className="table mt-2 text-sm">
              <thead>
                <tr>
                  <th>Meeting</th>
                  <th>When</th>
                  <th>Group</th>
                </tr>
              </thead>
              <tbody>
                {hacoaa.unmapped.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <a className="underline" href={withBase(`/meetings/${m.id}`)}>
                        {m.name}
                      </a>{" "}
                      <span className="font-mono text-xs text-stone-500">{m.slug}</span>
                    </td>
                    <td className="whitespace-nowrap">{m.day == null ? dayName(m.day) : `${dayName(m.day).slice(0, 3)} ${formatTime(m.time)}`}</td>
                    <td>{m.group ?? <span className="text-stone-400">none</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
      </Panel>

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
