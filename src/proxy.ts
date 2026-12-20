import { NextResponse, type NextRequest } from "next/server";

// Pages support guest mode. Account data always requires a live server session.
export function proxy(request: NextRequest) {
  const id = crypto.randomUUID();
  const origin = request.headers.get("origin");
  const expected = process.env.NEXTAUTH_URL
    ? new URL(process.env.NEXTAUTH_URL).origin
    : request.nextUrl.origin;
  if (
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== expected))
  ) {
    return NextResponse.json(
      { code: "ORIGIN_DENIED", data: null, message: "请从应用内重试" },
      { status: 403 },
    );
  }
  const headers = new Headers(request.headers);
  headers.set("x-request-id", id);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("X-Request-ID", id);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
export const config = { matcher: ["/api/:path*"] };
