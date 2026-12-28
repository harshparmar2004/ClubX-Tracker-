import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { hashPassword } from "@/lib/crypto";
import {
  listProfiles,
  recordAuditLog,
  removeProfile,
  setProfilePassword,
  updateProfileRole,
} from "@/lib/db/repository";
import type { UserRole } from "@/lib/db/types";
import { getClientIp } from "@/lib/security/rate-limit";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    password?: string;
    resetPassword?: boolean;
  };

  try {
    const existing = (await listProfiles(auth.ctx)).find((p) => p.id === id);

    if (body.resetPassword) {
      const profile = await setProfilePassword(auth.ctx, id, null);
      await recordAuditLog(auth.ctx, {
        actor_id: auth.user.id,
        actor_email: auth.user.email,
        action: "super_admin.password_reset",
        target_type: "profile",
        target_id: existing?.email ?? id,
        summary: `Cleared password for ${existing?.email ?? id} (first-time setup re-enabled).`,
        ip_address: getClientIp(request),
        ok: true,
      });
      return NextResponse.json({ profile });
    }

    if (typeof body.password === "string" && body.password.trim().length > 0) {
      const trimmed = body.password.trim();
      if (trimmed.length < 8) {
        return NextResponse.json(
          { error: "Password must be at least 8 characters." },
          { status: 400 }
        );
      }
      const profile = await setProfilePassword(
        auth.ctx,
        id,
        hashPassword(trimmed),
        { activate: true }
      );
      await recordAuditLog(auth.ctx, {
        actor_id: auth.user.id,
        actor_email: auth.user.email,
        action: "super_admin.password_updated",
        target_type: "profile",
        target_id: existing?.email ?? id,
        summary: `Updated Super Admin password for ${existing?.email ?? id}.`,
        ip_address: getClientIp(request),
        ok: true,
      });
      return NextResponse.json({ profile });
    }

    // Private workspace: authorized accounts are always Super Admins
    const role: UserRole = "admin";
    const profile = await updateProfileRole(auth.ctx, id, role);
    return NextResponse.json({ profile });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update Super Admin" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  try {
    const existing = (await listProfiles(auth.ctx)).find((p) => p.id === id);
    await removeProfile(auth.ctx, id);
    await recordAuditLog(auth.ctx, {
      actor_id: auth.user.id,
      actor_email: auth.user.email,
      action: "super_admin.revoked",
      target_type: "profile",
      target_id: existing?.email ?? id,
      summary: `Revoked Super Admin access for ${existing?.email ?? id}.`,
      ip_address: getClientIp(request),
      ok: true,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove member" },
      { status: 400 }
    );
  }
}
