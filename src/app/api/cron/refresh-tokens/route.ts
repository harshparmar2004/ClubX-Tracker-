import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/db/repository";
import { runRefreshTokensJob } from "@/lib/jobs/refresh-tokens";
import { getClientIp } from "@/lib/security/rate-limit";

export async function GET(request: Request) {
  const ip = getClientIp(request);
  if (!verifyCronRequest(request)) {
    await recordAuditLog(
      { role: "system", userId: null },
      {
        actor_email: "cron@unverified",
        action: "cron.unauthorized",
        target_type: "cron",
        target_id: "refresh-tokens",
        summary: "Rejected unauthorized request to /api/cron/refresh-tokens.",
        ip_address: ip,
        ok: false,
      }
    );
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await runRefreshTokensJob();
  await recordAuditLog(
    { role: "system", userId: null },
    {
      actor_email: "cron@pagetracker.system",
      action: "cron.refresh_tokens",
      target_type: "cron",
      target_id: "refresh-tokens",
      summary: `Token refresh job: ${summary.refreshed} refreshed, ${summary.failed} failed, ${summary.warnings} expiring warnings.`,
      ip_address: ip,
      ok: summary.failed === 0,
    }
  );
  return NextResponse.json(summary);
}

export async function POST(request: Request) {
  return GET(request);
}
