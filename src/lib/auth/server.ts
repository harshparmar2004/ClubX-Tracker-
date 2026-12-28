import { createNeonAuth } from "@neon/auth/next/server";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { signToken, verifySignedToken } from "@/lib/crypto";
import {
  findOrCreateProfileForUser,
  getProfileAuthByEmail,
  type AccessContext,
} from "@/lib/db/repository";
import type { SessionUser } from "@/lib/db/types";

export const DEMO_SESSION_COOKIE = "pt_demo_session";

export function isNeonAuthConfigured(): boolean {
  return Boolean(
    process.env.NEON_AUTH_BASE_URL &&
      process.env.NEON_AUTH_COOKIE_SECRET &&
      process.env.NEON_AUTH_COOKIE_SECRET.length >= 32
  );
}

let cachedNeonAuth: ReturnType<typeof createNeonAuth> | null = null;

export function getNeonAuth() {
  if (!isNeonAuthConfigured()) return null;
  if (!cachedNeonAuth) {
    cachedNeonAuth = createNeonAuth({
      baseUrl: process.env.NEON_AUTH_BASE_URL!,
      cookies: { secret: process.env.NEON_AUTH_COOKIE_SECRET! },
    });
  }
  return cachedNeonAuth;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  // 1. Primary path: Managed Neon Auth (still enforced against authorized Super Admins in `profiles`)
  const neonAuth = getNeonAuth();
  if (neonAuth) {
    try {
      const { data: session } = await neonAuth.getSession();
      if (session?.user?.id && session.user.email) {
        const profile = await findOrCreateProfileForUser({
          id: session.user.id,
          email: session.user.email,
          name: session.user.name || session.user.email.split("@")[0],
        });
        if (!profile || profile.role !== "admin") return null;
        return {
          id: profile.id,
          email: profile.email,
          name: profile.name,
          role: profile.role,
          authMode: "neon",
        };
      }
    } catch {
      // Fall through to DB-backed signed session cookie
    }
  }

  // 2. Signed DB-backed Super Admin session cookie (HMAC-SHA256 verified + live `profiles` allowlist check)
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(DEMO_SESSION_COOKIE)?.value;
    if (raw) {
      const verified = verifySignedToken<{
        id: string;
        email: string;
        name: string;
      }>(raw);
      if (verified?.id && verified.email) {
        // Strictly check live database allowlist on every request so revoking an admin kicks them out immediately
        const liveProfile = await getProfileAuthByEmail(verified.email);
        if (!liveProfile || liveProfile.role !== "admin") {
          return null;
        }
        return {
          id: liveProfile.id,
          email: liveProfile.email,
          name: liveProfile.name,
          role: liveProfile.role,
          authMode: "demo",
        };
      }
    }
  } catch {
    // Invalid signature or missing ENCRYPTION_KEY
  }

  return null;
}

export function createDemoSessionToken(user: {
  id: string;
  email: string;
  name: string;
}): string {
  return signToken(user, 60 * 60 * 24 * 7); // 7 days
}

export function toAccessContext(user: SessionUser): AccessContext {
  return { role: user.role, userId: user.id };
}

export async function requireApiSession(): Promise<
  | { ok: true; user: SessionUser; ctx: AccessContext }
  | { ok: false; response: NextResponse }
> {
  const user = await getSessionUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, user, ctx: toAccessContext(user) };
}

export async function requireApiAdmin(): Promise<
  | { ok: true; user: SessionUser; ctx: AccessContext }
  | { ok: false; response: NextResponse }
> {
  const authResult = await requireApiSession();
  if (!authResult.ok) return authResult;
  if (authResult.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: admin role required" },
        { status: 403 }
      ),
    };
  }
  return authResult;
}
