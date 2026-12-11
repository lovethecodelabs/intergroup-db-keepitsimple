import { connection, type NextRequest } from "next/server";
import { getUser } from "@/lib/auth";
import { exportGroupMap } from "@/lib/group-map";

// The groups:export CSV, for admins: WordPress ID, Group Name, Group ID (suggested), Match, Meetings.
export async function GET(request: NextRequest) {
  await connection();
  const user = await getUser();
  // A plain 403 rather than redirect(): in a route handler that would drop BASE_PATH.
  if (user?.role !== "admin") return new Response("Admins only.", { status: 403 });
  const source = (request.nextUrl.searchParams.get("source") ?? "hacoaa").replace(/[^a-z0-9-]/gi, "") || "hacoaa";
  const { csv } = exportGroupMap(source);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${source}-group-map.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
