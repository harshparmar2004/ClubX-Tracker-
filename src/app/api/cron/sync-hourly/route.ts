import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/db/repository";
import { runHourlySyncJob } from "@/lib/jobs/sync-hourly";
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
        target_id: "sync-hourly",
        summary: "Rejected unauthorized request to /api/cron/sync-hourly.",
        ip_address: ip,
        ok: false,
      }
    );
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const summary = await runHourlySyncJob({
    mode: "full",
    jobName: "sync-safety",
  });
  await recordAuditLog(
    { role: "system", userId: null },
    {
      actor_email: "cron@pagetracker.system",
      action: "cron.sync_safety",
      target_type: "cron",
      target_id: "sync-hourly",
      summary: `Scheduled safety sync completed: ${summary.succeeded}/${summary.totalProcessed} pages synced (${summary.failed} failed).`,
      ip_address: ip,
      ok: summary.failed === 0,
    }
  );
  return NextResponse.json(summary);
}

export async function POST(request: Request) {
  return GET(request);
}
