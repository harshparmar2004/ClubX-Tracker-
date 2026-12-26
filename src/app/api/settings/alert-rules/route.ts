import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  recordAuditLog,
  updateAppConfig,
} from "@/lib/db/repository";
import type { AlertRules } from "@/lib/db/types";
import { getClientIp } from "@/lib/security/rate-limit";

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const config = await getAppConfigPublic(auth.ctx);
  return NextResponse.json({
    alert_rules: config.alert_rules,
    isAdmin: auth.user.role === "admin",
  });
}

export async function PUT(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as Partial<AlertRules>;
  const current = await getAppConfigPublic(auth.ctx);

  const nextRules: AlertRules = {
    missed_day:
      typeof body.missed_day === "boolean"
        ? body.missed_day
        : current.alert_rules.missed_day,
    token_expiring:
      typeof body.token_expiring === "boolean"
        ? body.token_expiring
        : current.alert_rules.token_expiring,
    token_failed:
      typeof body.token_failed === "boolean"
        ? body.token_failed
        : current.alert_rules.token_failed,
    sync_failed:
      typeof body.sync_failed === "boolean"
        ? body.sync_failed
        : current.alert_rules.sync_failed,
  };

  const updated = await updateAppConfig(auth.ctx, { alert_rules: nextRules });
  const enabledList = (Object.keys(nextRules) as Array<keyof AlertRules>).filter(
    (k) => nextRules[k]
  );
  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "settings.alert_rules_updated",
    target_type: "app_config",
    target_id: "1",
    summary: `Updated alert rules (${enabledList.length}/4 active: ${enabledList.join(", ") || "none"}).`,
    ip_address: getClientIp(request),
    ok: true,
  });
  return NextResponse.json({ alert_rules: updated.alert_rules });
}
