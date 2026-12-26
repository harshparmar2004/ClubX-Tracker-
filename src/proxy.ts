import { NextResponse, type NextRequest } from "next/server";
import { DEMO_SESSION_COOKIE, getNeonAuth } from "@/lib/auth/server";

const PUBLIC_PREFIXES = [
  "/login",
  "/auth",
  "/api/auth",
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

  // When Neon Auth is configured, delegate directly to Managed Neon Auth middleware
  const neonAuth = getNeonAuth();
  if (neonAuth) {
    const mw = neonAuth.middleware({
      loginUrl: "/login",
      publicRoutes: PUBLIC_PREFIXES,
    });
    return mw(request);
  }

  // Fail closed in production if Managed Neon Auth is not configured
  if (process.env.NODE_ENV === "production") {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Authentication service is not configured." },
        { status: 503 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Signed local Super Admin cookie check in local development when Neon Auth is not configured
  // (full HMAC verification & Super Admin allowlist check happen in server components & APIs)
  const hasCookie = Boolean(request.cookies.get(DEMO_SESSION_COOKIE)?.value);
  if (!hasCookie) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirectTo", pathname);
    return NextResponse.redirect(loginUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.svg|logo.svg|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)",
  ],
};
