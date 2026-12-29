import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/db/repository";
import { runCloseDayJob } from "@/lib/jobs/close-day";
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
        target_id: "close-day",
        summary: "Rejected unauthorized request to /api/cron/close-day.",
        ip_address: ip,
        ok: false,
      }
    );
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Run one final live sync right before locking at the 10:30 PM IST hard deadline
  // so every story/reel posted up to 10:29:59 PM IST is captured, and anything posted
  // at/after 10:30:00 PM IST is strictly excluded from today's compliance.
  const url = new URL(request.url);
  let finalSync: { succeeded: number; totalProcessed: number; failed: number } | null = null;
  if (url.searchParams.get("finalSync") === "1") {
    const syncRes = await runHourlySyncJob({
      mode: "daily_live",
      jobName: "sync-deadline-final",
    });
    finalSync = {
      succeeded: syncRes.succeeded,
      totalProcessed: syncRes.totalProcessed,
      failed: syncRes.failed,
    };
  }

  const summary = await runCloseDayJob();
  await recordAuditLog(
    { role: "system", userId: null },
    {
      actor_email: "cron@pagetracker.system",
      action: "cron.close_day",
      target_type: "cron",
      target_id: "close-day",
      summary: `Close-day check completed${finalSync ? ` (final sync ${finalSync.succeeded}/${finalSync.totalProcessed})` : ""}: locked ${summary.lockedCount} daily records (${summary.skippedAlreadyLocked} already locked).`,
      ip_address: ip,
      ok: true,
    }
  );
  return NextResponse.json({ ...summary, finalSync });
}

export async function POST(request: Request) {
  return GET(request);
}
