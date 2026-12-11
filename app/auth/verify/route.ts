import { connection, type NextRequest } from "next/server";
import { getUser, redeemLoginToken } from "@/lib/auth";
import { withBase } from "@/lib/format";

// The emailed sign-in link lands here: exchange the token for a session and go to Meetings.
export async function GET(request: NextRequest) {
  await connection();
  const token = request.nextUrl.searchParams.get("token");
  const ok = token ? await redeemLoginToken(token) : false;
  // A used link is fine if this browser is already signed in (e.g. the link was clicked twice).
  const to = ok || (await getUser()) ? "/meetings" : "/?expired=1";
  // A relative redirect that keeps BASE_PATH: redirect() in a route handler drops it, and an absolute
  // URL built from the request's host can come out as http:// or with the wrong port behind nginx.
  // The session cookie set above rides along on this response.
  return new Response(null, { status: 307, headers: { Location: withBase(to) } });
}
