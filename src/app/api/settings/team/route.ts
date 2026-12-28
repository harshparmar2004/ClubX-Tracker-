import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import { hashPassword } from "@/lib/crypto";
import {
  inviteTeamMember,
  listProfiles,
  recordAuditLog,
} from "@/lib/db/repository";
import { getClientIp } from "@/lib/security/rate-limit";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function deriveNameFromEmail(email: string): string {
  const local = email.split("@")[0] || "Super Admin";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const allProfiles = await listProfiles(auth.ctx);
  // Private workspace: expose authorized Super Admins only
  const superAdmins = allProfiles.filter((p) => p.role === "admin");

  return NextResponse.json({
    profiles: superAdmins,
    currentUserId: auth.user.id,
    isAdmin: auth.user.role === "admin",
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    email?: string;
    emails?: string[];
    name?: string;
    password?: string;
  };

  // Support either a single email or multiple comma/newline/space-separated Super Admin emails
  const rawTokens: string[] = [];
  if (Array.isArray(body.emails)) {
    for (const item of body.emails) {
      if (typeof item === "string") rawTokens.push(item);
    }
  }
  if (typeof body.email === "string" && body.email.trim()) {
    rawTokens.push(...body.email.split(/[\s,;]+/));
  }

  const uniqueEmails = Array.from(
    new Set(
      rawTokens
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length > 0)
    )
  );

  if (uniqueEmails.length === 0) {
    return NextResponse.json(
      { error: "Enter at least one valid email address to grant Super Admin access." },
      { status: 400 }
    );
  }

  const invalid = uniqueEmails.filter((e) => !EMAIL_RE.test(e));
  if (invalid.length > 0) {
    return NextResponse.json(
      { error: `Invalid email address: ${invalid[0]}` },
      { status: 400 }
    );
  }

  const explicitName = (body.name || "").trim();
  const initialPassword = (body.password || "").trim();
  if (initialPassword.length > 0 && initialPassword.length < 8) {
    return NextResponse.json(
      { error: "Initial password must be at least 8 characters (or leave blank for first-time self-setup)." },
      { status: 400 }
    );
  }
  const passwordHash =
    initialPassword.length >= 8 ? hashPassword(initialPassword) : undefined;

  const createdProfiles = [];
  for (const email of uniqueEmails) {
    const displayName =
      uniqueEmails.length === 1 && explicitName
        ? explicitName
        : deriveNameFromEmail(email);

    const profile = await inviteTeamMember(auth.ctx, {
      email,
      name: displayName,
      role: "admin", // Strictly Super Admin — never Viewer
      password_hash: passwordHash,
    });
    createdProfiles.push(profile);
  }

  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "super_admin.granted",
    target_type: "profile",
    target_id: createdProfiles.map((p) => p.email).join(", "),
    summary: `Granted Super Admin access to ${createdProfiles.map((p) => p.email).join(", ")}.`,
    ip_address: getClientIp(request),
    ok: true,
  });

  return NextResponse.json({
    profile: createdProfiles[0],
    profiles: createdProfiles,
    addedCount: createdProfiles.length,
  });
}
