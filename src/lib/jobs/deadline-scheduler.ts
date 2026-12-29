import {
  getAppConfigPublic,
  listDailyRecords,
  listPagesSafe,
  recordAuditLog,
  type AccessContext,
} from "@/lib/db/repository";
import { runCloseDayJob } from "@/lib/jobs/close-day";
import { runHourlySyncJob } from "@/lib/jobs/sync-hourly";
import { startManualSyncJob } from "@/lib/jobs/sync-manager";
import {
  getDailyDeadlineState,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

/** Auto-refresh cadence during the 10:00 PM – 10:30 PM IST final window (5 minutes) */
const AUTO_REFRESH_INTERVAL_MS = 5 * 60_000;
/** Lightweight scheduler tick interval (30 seconds) */
const TICK_INTERVAL_MS = 30_000;

interface DeadlineSchedulerState {
  started: boolean;
  timer: ReturnType<typeof setInterval> | null;
  tickInFlight: boolean;
  lastWindowSyncMs: number;
  lastFinalizedDateKey: string | null;
  finalizingInFlight: boolean;
}

const g = globalThis as unknown as {
  __pagetrackerDeadlineScheduler?: DeadlineSchedulerState;
};

function getSchedulerState(): DeadlineSchedulerState {
  if (!g.__pagetrackerDeadlineScheduler) {
    g.__pagetrackerDeadlineScheduler = {
      started: false,
      timer: null,
      tickInFlight: false,
      lastWindowSyncMs: 0,
      lastFinalizedDateKey: null,
      finalizingInFlight: false,
    };
  }
  return g.__pagetrackerDeadlineScheduler;
}

/**
 * Single tick of the 10:00 PM – 10:30 PM IST auto-refresh & 10:30 PM hard-deadline lock scheduler:
 * - Between 10:00 PM and 10:30 PM IST (`auto_refresh` phase):
 *   Automatically syncs every active connected account every 5 minutes (single-flight).
 * - Immediately at/after 10:30 PM IST (`closed` phase):
 *   Runs one final live capture + `runCloseDayJob()` to permanently lock today's daily_records
 *   strictly counting only items posted between 12:00 AM and 10:30 PM IST.
 */
export async function runDeadlineSchedulerTick(now = new Date()): Promise<void> {
  const state = getSchedulerState();
  if (state.tickInFlight) return;
  state.tickInFlight = true;

  try {
    const config = await getAppConfigPublic(SYSTEM_CTX);
    const todayKey = toDateKeyInTimezone(now, config.timezone);
    const deadline = getDailyDeadlineState({
      dateKey: todayKey,
      timeZone: config.timezone,
      dailyCutoffHour: config.daily_cutoff_hour,
      hardDeadlineTime: config.manager_review_time,
      now,
    });

    // 1. Final Auto-Refresh Window (10:00 PM -> 10:30 PM IST)
    if (deadline.inAutoRefreshWindow) {
      const elapsed = now.getTime() - state.lastWindowSyncMs;
      if (elapsed >= AUTO_REFRESH_INTERVAL_MS) {
        state.lastWindowSyncMs = now.getTime();
        await startManualSyncJob({
          triggeredBy: "auto-refresh@10pm-window",
          mode: "daily_live",
          force: true,
        });
      }
      return;
    }

    // 2. Hard Deadline Reached (10:30 PM IST onward): final sync + lock today permanently once
    if (
      deadline.cutoffPassed &&
      state.lastFinalizedDateKey !== todayKey &&
      !state.finalizingInFlight
    ) {
      const pages = await listPagesSafe(SYSTEM_CTX);
      const activePages = pages.filter(
        (p) => p.status !== "paused" && p.is_connected
      );
      if (activePages.length === 0) {
        state.lastFinalizedDateKey = todayKey;
        return;
      }

      // Check if today is already permanently locked for all active pages
      const todayRecs = await listDailyRecords(SYSTEM_CTX, {
        startDate: todayKey,
        endDate: todayKey,
      });
      const lockedSet = new Set(
        todayRecs.filter((r) => r.locked_at !== null).map((r) => r.page_id)
      );
      const needsFinalLock = activePages.some((p) => !lockedSet.has(p.id));
      if (!needsFinalLock) {
        state.lastFinalizedDateKey = todayKey;
        return;
      }

      state.finalizingInFlight = true;
      try {
        await runHourlySyncJob({
          mode: "daily_live",
          jobName: "sync-deadline-final",
        });
        const closeRes = await runCloseDayJob(now);
        state.lastFinalizedDateKey = todayKey;

        await recordAuditLog(SYSTEM_CTX, {
          actor_email: "scheduler@pagetracker.system",
          action: "cron.close_day",
          target_type: "fleet",
          target_id: todayKey,
          summary: `Hard deadline (${config.manager_review_time} ${config.timezone}) reached: ran final live capture and permanently locked ${closeRes.lockedCount} daily records for ${todayKey}.`,
          ok: true,
        });
      } finally {
        state.finalizingInFlight = false;
      }
    }
  } catch {
    // Non-fatal background tick; retries cleanly on next 30s tick or Render cron
  } finally {
    state.tickInFlight = false;
  }
}

/**
 * Starts the idempotent Node-side 10:00–10:30 PM auto-refresh & 10:30 PM hard-deadline lock loop.
 * Safe to invoke multiple times across routes or Next.js instrumentation.
 */
export function ensureDeadlineSchedulerStarted(): void {
  if (typeof window !== "undefined") return;
  const state = getSchedulerState();
  if (state.started) return;
  state.started = true;

  // Run first check after short boot delay, then every 30s
  const bootTimer = setTimeout(() => {
    void runDeadlineSchedulerTick();
  }, 4_000);
  if (typeof bootTimer.unref === "function") bootTimer.unref();

  state.timer = setInterval(() => {
    void runDeadlineSchedulerTick();
  }, TICK_INTERVAL_MS);
  if (typeof state.timer.unref === "function") state.timer.unref();
}
