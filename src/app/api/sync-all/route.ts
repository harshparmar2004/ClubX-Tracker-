import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { getAppConfigPublic } from "@/lib/db/repository";
import { ensureDeadlineSchedulerStarted } from "@/lib/jobs/deadline-scheduler";
import type { SyncMode } from "@/lib/jobs/sync-hourly";
import {
  getManualSyncStatus,
  startManualSyncJob,
} from "@/lib/jobs/sync-manager";
import {
  formatHourLabel12h,
  getDailyDeadlineState,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";
import { getClientIp } from "@/lib/security/rate-limit";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;
  ensureDeadlineSchedulerStarted();

  const [state, config] = await Promise.all([
    getManualSyncStatus(),
    getAppConfigPublic(auth.ctx),
  ]);
  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const deadline = getDailyDeadlineState({
    dateKey: todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    now,
  });

  return NextResponse.json({
    ...state,
    deadline: {
      ...deadline,
      autoRefreshLabel: formatHourLabel12h(config.daily_cutoff_hour),
      deadlineLabel: formatHourLabel12h(config.manager_review_time || "22:30"),
    },
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;
  ensureDeadlineSchedulerStarted();

  const body = (await request.json().catch(() => ({}))) as {
    mode?: SyncMode;
    force?: boolean;
  };
  const mode: SyncMode = body.mode === "full" ? "full" : "daily_live";
  const force = Boolean(body.force);

  // Strict hard-deadline enforcement: after 10:30 PM IST (manager_review_time),
  // today's tracking window is permanently closed and no live daily task requests are accepted.
  const config = await getAppConfigPublic(auth.ctx);
  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const deadline = getDailyDeadlineState({
    dateKey: todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    now,
  });

  if (mode === "daily_live" && deadline.cutoffPassed) {
    const deadlineLabel = formatHourLabel12h(
      config.manager_review_time || "22:30"
    );
    const tzLabel =
      config.timezone === "Asia/Kolkata" ? "IST" : config.timezone;
    const state = await getManualSyncStatus();
    return NextResponse.json(
      {
        error: `Daily tracking deadline (${deadlineLabel} ${tzLabel}) has passed. Today's tasks are locked and no further updates are accepted until 12:00 AM ${tzLabel}.`,
        deadlineClosed: true,
        deadline: {
          ...deadline,
          autoRefreshLabel: formatHourLabel12h(config.daily_cutoff_hour),
          deadlineLabel,
        },
        ...state,
      },
      { status: 403 }
    );
  }

  const outcome = await startManualSyncJob({
    triggeredBy: auth.user.email,
    actorId: auth.user.id,
    ipAddress: getClientIp(request),
    mode,
    force,
  });

  if (outcome.kind === "cooldown") {
    return NextResponse.json(
      {
        error: `Fleet was just synced. Wait ${outcome.state.cooldownRemainingSeconds}s or force refresh.`,
        cooldownActive: true,
        ...outcome.state,
      },
      { status: 429 }
    );
  }

  return NextResponse.json(
    {
      alreadyRunning: outcome.kind === "already_running",
      ...outcome.state,
    },
    { status: 202 }
  );
}
