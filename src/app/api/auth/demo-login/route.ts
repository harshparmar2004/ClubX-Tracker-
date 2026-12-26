import { NextResponse } from "next/server";
import {
  createDemoSessionToken,
  DEMO_SESSION_COOKIE,
  getSessionUser,
  isNeonAuthConfigured,
} from "@/lib/auth/server";
import { isDemoModeEnabled } from "@/lib/db/pool";
import { listProfiles, recordAuditLog } from "@/lib/db/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const DEMO_CREDENTIALS: Record<
  string,
  { password: string; id: string; name: string }
> = IS_PRODUCTION
  ? {}
  : {
      "admin@pagetracker.local": {
        password: "admin123",
        id: "demo-admin-1",
        name: "Alex Rivera",
      },
      "ops@pagetracker.local": {
        password: "admin123",
        id: "demo-admin-2",
        name: "Samira Shah",
      },
    };

export async function GET() {
  const user = await getSessionUser();
  const localAuthEnabled =
    !IS_PRODUCTION && (!isNeonAuthConfigured() || isDemoModeEnabled());
  return NextResponse.json({
    demoMode: !IS_PRODUCTION && isDemoModeEnabled(),
    localAuthEnabled,
    neonAuthEnabled: isNeonAuthConfigured(),
    user,
  });
}

export async function POST(request: Request) {
  if (IS_PRODUCTION) {
    return NextResponse.json(
      {
        error:
          "Local development login is disabled in production. Sign in via Managed Neon Auth.",
      },
      { status: 403 }
    );
  }

  if (isNeonAuthConfigured() && !isDemoModeEnabled()) {
    return NextResponse.json(
      { error: "Local login is disabled when Managed Neon Auth is configured." },
      { status: 403 }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit({
    key: `login:${ip}`,
    limit: 15,
    windowMs: 5 * 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many sign-in attempts. Please wait ${rl.retryAfterSeconds}s and try again.`,
      },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Email and password are required." },
      { status: 400 }
    );
  }

  // Check built-in demo Super Admin credentials or authorized Super Admin emails
  let userRecord = DEMO_CREDENTIALS[email];
  if (userRecord) {
    if (password !== userRecord.password) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }
  } else {
    const profiles = await listProfiles({ role: "system", userId: null });
    const match = profiles.find(
      (p) => p.email.toLowerCase() === email && p.role === "admin"
    );
    if (!match) {
      await recordAuditLog(
        { role: "system", userId: null },
        {
          actor_email: email,
          action: "auth.sign_in_denied",
          target_type: "auth",
          target_id: email,
          summary: `Blocked sign-in attempt for unauthorized email ${email}.`,
          ip_address: ip,
          ok: false,
        }
      );
      return NextResponse.json(
        { error: "Access denied. This email is not authorized as a Super Admin." },
        { status: 403 }
      );
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters." },
        { status: 401 }
      );
    }
    userRecord = { id: match.id, name: match.name, password };
  }

  const token = createDemoSessionToken({
    id: userRecord.id,
    email,
    name: userRecord.name,
  });

  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";

  const res = NextResponse.json({
    ok: true,
    user: { id: userRecord.id, email, name: userRecord.name },
  });
  res.cookies.set(DEMO_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(DEMO_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
