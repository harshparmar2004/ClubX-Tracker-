import { NextResponse } from "next/server";
import {
  createDemoSessionToken,
  DEMO_SESSION_COOKIE,
  getSessionUser,
  isNeonAuthConfigured,
} from "@/lib/auth/server";
import { hashPassword, safeEqual, verifyPassword } from "@/lib/crypto";
import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  findOrCreateProfileForUser,
  getProfileAuthByEmail,
  recordAuditLog,
  setProfilePassword,
} from "@/lib/db/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const DEV_BOOTSTRAP_PASSWORDS: Record<string, string> = IS_PRODUCTION
  ? {}
  : {
      "admin@pagetracker.local": "admin123",
      "ops@pagetracker.local": "admin123",
    };

function buildSessionResponse(
  request: Request,
  user: { id: string; email: string; name: string },
  extra?: Record<string, unknown>
) {
  const token = createDemoSessionToken(user);
  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";

  const res = NextResponse.json({
    ok: true,
    user,
    ...extra,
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

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({
    demoMode: !IS_PRODUCTION && isDemoModeEnabled(),
    // DB-backed authorized-email auth works in both dev and production (Neon Postgres / local)
    localAuthEnabled: true,
    devQuickFillEnabled: !IS_PRODUCTION && !isNeonAuthConfigured(),
    neonAuthEnabled: isNeonAuthConfigured(),
    user,
  });
}

export async function POST(request: Request) {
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
    confirmPassword?: string;
    mode?: "signin" | "activate";
  };

  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";
  const confirmPassword = body.confirmPassword || "";
  const mode = body.mode === "activate" ? "activate" : "signin";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Work email and password are required." },
      { status: 400 }
    );
  }

  // 1. Strict database allowlist lookup — ONLY emails authorized in Settings -> Super Admins
  let profile = await getProfileAuthByEmail(email);

  // Optional production-safe bootstrap via env vars (ADMIN_BOOTSTRAP_EMAIL + ADMIN_BOOTSTRAP_PASSWORD)
  const bootstrapEmail = (process.env.ADMIN_BOOTSTRAP_EMAIL || "")
    .trim()
    .toLowerCase();
  const bootstrapPassword = (process.env.ADMIN_BOOTSTRAP_PASSWORD || "").trim();

  if (!profile && bootstrapEmail && email === bootstrapEmail) {
    const created = await findOrCreateProfileForUser({
      id: `bootstrap-${email}`,
      email,
      name: "Super Admin",
    });
    if (created) {
      profile = await getProfileAuthByEmail(email);
    }
  }

  if (!profile || profile.role !== "admin") {
    await recordAuditLog(
      { role: "system", userId: null },
      {
        actor_email: email,
        action: "auth.sign_in_denied",
        target_type: "auth",
        target_id: email,
        summary: `Blocked ${mode} attempt for unauthorized email ${email}.`,
        ip_address: ip,
        ok: false,
      }
    );
    return NextResponse.json(
      {
        error:
          "Access denied. This email is not authorized. Ask a Super Admin to add your email in Settings → Super Admins, or open the Company Live Board.",
      },
      { status: 403 }
    );
  }

  // 2. First-time password activation flow for authorized emails pre-added in Settings
  if (mode === "activate") {
    if (profile.password_hash) {
      return NextResponse.json(
        {
          error:
            "This Super Admin account already has a password set. Please sign in with your password.",
        },
        { status: 409 }
      );
    }
    if (password.length < 8) {
      return NextResponse.json(
        { error: "Choose a password with at least 8 characters." },
        { status: 400 }
      );
    }
    if (password !== confirmPassword) {
      return NextResponse.json(
        { error: "Passwords do not match. Please re-enter both fields." },
        { status: 400 }
      );
    }

    const hashed = hashPassword(password);
    const activated = await setProfilePassword(
      { role: "system", userId: profile.id },
      profile.id,
      hashed,
      { activate: true }
    );

    await recordAuditLog(
      { role: "system", userId: activated.id },
      {
        actor_id: activated.id,
        actor_email: activated.email,
        action: "auth.account_activated",
        target_type: "profile",
        target_id: activated.email,
        summary: `Super Admin ${activated.email} set their password and activated their account.`,
        ip_address: ip,
        ok: true,
      }
    );

    return buildSessionResponse(request, {
      id: activated.id,
      email: activated.email,
      name: activated.name,
    });
  }

  // 3. Standard Sign-In flow
  if (profile.password_hash) {
    if (!verifyPassword(password, profile.password_hash)) {
      await recordAuditLog(
        { role: "system", userId: null },
        {
          actor_email: email,
          action: "auth.sign_in_failed",
          target_type: "auth",
          target_id: email,
          summary: `Invalid password attempt for Super Admin ${email}.`,
          ip_address: ip,
          ok: false,
        }
      );
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    // Mark active on first login if an admin pre-assigned an initial password
    if (profile.status !== "active") {
      await findOrCreateProfileForUser({
        id: profile.id,
        email: profile.email,
        name: profile.name,
      });
    }

    await recordAuditLog(
      { role: "system", userId: profile.id },
      {
        actor_id: profile.id,
        actor_email: profile.email,
        action: "auth.sign_in",
        target_type: "auth",
        target_id: profile.email,
        summary: `Super Admin ${profile.email} signed in.`,
        ip_address: ip,
        ok: true,
      }
    );

    return buildSessionResponse(request, {
      id: profile.id,
      email: profile.email,
      name: profile.name,
    });
  }

  // 4. Profile exists in DB as authorized Super Admin, but has no password_hash yet
  // (a) Production-safe env bootstrap password for ADMIN_BOOTSTRAP_EMAIL
  if (
    bootstrapEmail &&
    email === bootstrapEmail &&
    bootstrapPassword.length >= 8 &&
    safeEqual(password, bootstrapPassword)
  ) {
    const hashed = hashPassword(password);
    const activated = await setProfilePassword(
      { role: "system", userId: profile.id },
      profile.id,
      hashed,
      { activate: true }
    );
    return buildSessionResponse(request, {
      id: activated.id,
      email: activated.email,
      name: activated.name,
    });
  }

  // (b) Local development-only convenience credentials (STRICTLY disabled in production)
  const devPassword = DEV_BOOTSTRAP_PASSWORDS[email];
  if (!IS_PRODUCTION && devPassword) {
    if (!safeEqual(password, devPassword)) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }
    return buildSessionResponse(request, {
      id: profile.id,
      email: profile.email,
      name: profile.name,
    });
  }

  // (c) Pre-authorized Super Admin whose password has not been assigned yet in backend / Settings
  return NextResponse.json(
    {
      error:
        "Password is not set for this account yet. Ask a Super Admin to assign a password in Settings → Super Admins.",
    },
    { status: 403 }
  );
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
