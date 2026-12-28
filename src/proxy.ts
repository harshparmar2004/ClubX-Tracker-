import { NextResponse, type NextRequest } from "next/server";
import { DEMO_SESSION_COOKIE, getNeonAuth } from "@/lib/auth/server";

const PUBLIC_PREFIXES = [
  "/login",
  "/board",
  "/auth",
  "/api/auth",
  "/api/public",
  "/api/cron",
  "/api/health",
  "/api/instagram/oauth/callback",
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  // Allow DB-backed signed Super Admin session cookies to pass through for full
  // HMAC signature + live `profiles` allowlist verification in server components & APIs.
  const hasDbSessionCookie = Boolean(
    request.cookies.get(DEMO_SESSION_COOKIE)?.value
  );
  if (hasDbSessionCookie) {
    return NextResponse.next();
  }

  // When Neon Auth is configured, delegate to Managed Neon Auth middleware
  const neonAuth = getNeonAuth();
  if (neonAuth) {
    const mw = neonAuth.middleware({
      loginUrl: "/login",
      publicRoutes: PUBLIC_PREFIXES,
    });
    return mw(request);
  }

  // No session cookie present -> reject APIs with 401 and redirect pages to /login
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("redirectTo", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|logo.svg|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)",
  ],
};
