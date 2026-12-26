import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/db/repository";
import { runCloseDayJob } from "@/lib/jobs/close-day";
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
  const summary = await runCloseDayJob();
  await recordAuditLog(
    { role: "system", userId: null },
    {
      actor_email: "cron@pagetracker.system",
      action: "cron.close_day",
      target_type: "cron",
      target_id: "close-day",
      summary: `Close-day check completed: locked ${summary.lockedCount} daily records (${summary.skippedAlreadyLocked} already locked).`,
      ip_address: ip,
      ok: true,
    }
  );
  return NextResponse.json(summary);
}

export async function POST(request: Request) {
  return GET(request);
}
