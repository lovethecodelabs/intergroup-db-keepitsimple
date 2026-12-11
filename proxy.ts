import { NextResponse, type NextRequest } from "next/server";

// Optimistic check only: pages and actions verify the session themselves.
// The home page (sign-in) is public, and checks the session itself.
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/") return;
  if (!request.cookies.has("session")) {
    // Clone nextUrl rather than new URL("/", …), so a BASE_PATH (/intergroup) is kept.
    const home = request.nextUrl.clone();
    home.pathname = "/";
    home.search = "";
    return NextResponse.redirect(home);
  }
}

export const config = {
  matcher: ["/((?!auth|submit|demo|meetings\\.json|_next|favicon\\.ico|.*\\.(?:svg|png|ico|txt)$).*)"],
};
