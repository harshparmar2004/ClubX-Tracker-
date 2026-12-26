import { NextResponse } from "next/server";
import { verifyCronRequest } from "@/lib/crypto";
import { recordAuditLog } from "@/lib/db/repository";
import { runCloseMonthJob } from "@/lib/jobs/close-month";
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
        target_id: "close-month",
        summary: "Rejected unauthorized request to /api/cron/close-month.",
        ip_address: ip,
        ok: false,
      }
    );
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const yearParam = url.searchParams.get("year");
  const monthParam = url.searchParams.get("month");
  const allowBackfill = url.searchParams.get("backfill") === "true";

  const summary = await runCloseMonthJob(new Date(), {
    year: yearParam ? Number(yearParam) : undefined,
    month: monthParam ? Number(monthParam) : undefined,
    allowBackfill,
  });
  await recordAuditLog(
    { role: "system", userId: null },
    {
      actor_email: "cron@pagetracker.system",
      action: "cron.close_month",
      target_type: "cron",
      target_id: "close-month",
      summary: `Month-end archive job (${summary.targetYear}-${String(summary.targetMonth).padStart(2, "0")}): locked ${summary.lockedCount} snapshots (${summary.skippedAlreadyLocked} already locked).`,
      ip_address: ip,
      ok: true,
    }
  );
  return NextResponse.json(summary);
}

export async function POST(request: Request) {
  return GET(request);
}
