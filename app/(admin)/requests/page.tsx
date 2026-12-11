import type { Metadata } from "next";
import Link from "next/link";
import { withBase } from "@/lib/format";
import { requireUser } from "@/lib/auth";
import { db, type Meeting, type MeetingRequest } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { pageOf, pageOfIds } from "@/lib/paging";
import { InfiniteRows } from "@/components/infinite-rows";
import { ExternalLinkIcon } from "@/components/external-link-icon";

// Admin pages read the session and live data on every request.
export const instant = false;

export const metadata: Metadata = { title: "Requests" };

const KIND = { new: "New meeting", change: "Change", close: "Closed" };
const STATUSES = ["pending", "approved", "declined"] as const;

type Status = (typeof STATUSES)[number];

/** Requests with this status (all when null): oldest first while pending, newest first after. */
function findRequests(status: Status | null) {
  const order = status === "pending" ? "id" : "id DESC";
  const requests = status
    ? db.all<MeetingRequest>(`SELECT * FROM requests WHERE status = ? ORDER BY ${order}`, [status])
    : db.all<MeetingRequest>(`SELECT * FROM requests ORDER BY ${order}`);
  return requests.map((request) => ({
    request,
    meeting: request.meetingId ? (db.find("meetings", request.meetingId) as Meeting | undefined) ?? null : null,
  }));
}

function RequestRow({ row: { request, meeting } }: { row: ReturnType<typeof findRequests>[number] }) {
  return (
    <tr>
      <td>
        <Link className="link" href={`/requests/${request.id}`}>
          #{request.id}
        </Link>
      </td>
      <td>{KIND[request.kind]}</td>
      <td>
        <Link className="link row-link font-semibold" href={`/requests/${request.id}`}>
          {request.data.name ?? meeting?.name ?? "—"}
        </Link>
      </td>
      <td className="text-stone-600">
        {request.submitterName} {request.submitterEmail && <span className="text-xs">&lt;{request.submitterEmail}&gt;</span>}
      </td>
      <td className="whitespace-nowrap text-stone-600">{formatDateTime(request.createdAt)}</td>
    </tr>
  );
}

export default async function RequestsPage({ searchParams }: PageProps<"/requests">) {
  await requireUser();
  const params = await searchParams;
  const status = STATUSES.find((s) => s === params.status) ?? "pending";
  const rows = findRequests(status);

  const ids = rows.map((row) => row.request.id);
  async function loadMore(offset: number) {
    "use server";
    await requireUser();
    return pageOfIds(ids, offset, findRequests(null), (row) => row.request.id, (row) => <RequestRow key={row.request.id} row={row} />);
  }
  const first = pageOf(rows, 0, (row) => <RequestRow key={row.request.id} row={row} />);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1>Requests</h1>
        <a href={withBase("/submit")} className="btn" target="_blank" rel="noopener noreferrer">
          Open the public form
          <ExternalLinkIcon />
          <span className="sr-only">(opens in a new window)</span>
        </a>
      </div>
      {params.done && <p className="alert alert-success">Request #{params.done} is done.</p>}
      <nav className="segmented" aria-label="Request status">
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/requests?status=${s}`}
            className={`btn ${s === status ? "btn-primary" : ""}`}
            aria-current={s === status ? "page" : undefined}
          >
            {s[0].toUpperCase() + s.slice(1)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="text-sm text-stone-500">No {status} requests.</p>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Type</th>
                <th>Meeting</th>
                <th>From</th>
                <th>Received</th>
              </tr>
            </thead>
            <InfiniteRows key={status} next={first.next} loadMore={loadMore} colSpan={5}>
              {first.rows}
            </InfiniteRows>
          </table>
        </div>
      )}
    </div>
  );
}
