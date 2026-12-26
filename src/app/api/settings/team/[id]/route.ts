import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import {
  listProfiles,
  recordAuditLog,
  removeProfile,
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
  // Private workspace: authorized accounts are always Super Admins
  const role: UserRole = "admin";

  try {
    const profile = await updateProfileRole(auth.ctx, id, role);
    return NextResponse.json({ profile });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update role" },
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
