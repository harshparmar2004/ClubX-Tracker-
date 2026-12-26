import { randomUUID } from "node:crypto";
import {
  listPagesSafe,
  recordAuditLog,
  type AccessContext,
} from "@/lib/db/repository";
import {
  runHourlySyncJob,
  type PageSyncResult,
  type SyncMode,
} from "@/lib/jobs/sync-hourly";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

/** Soft cooldown between on-demand fleet syncs so accidental rapid clicks don't spam Meta */
export const MANUAL_SYNC_COOLDOWN_SECONDS = 60;

export type SyncJobStatusKind = "idle" | "running" | "completed" | "failed";

export interface SyncJobSnapshot {
  jobId: string | null;
  status: SyncJobStatusKind;
  mode: SyncMode;
  triggeredBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastSyncedAt: string | null;
  elapsedMs: number;
  durationMs: number | null;
  totalPages: number;
  completedPages: number;
  succeeded: number;
  failed: number;
  storiesNewTotal: number;
  reelsSnapshottedTotal: number;
  activeCities: string[];
  failures: Array<{ pageId: string; cityName: string; error: string }>;
  warnings: Array<{ pageId: string; cityName: string; warning: string }>;
  cooldownSeconds: number;
  cooldownRemainingSeconds: number;
  percent: number;
}

interface InternalSyncState {
  jobId: string | null;
  status: SyncJobStatusKind;
  mode: SyncMode;
  triggeredBy: string | null;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  totalPages: number;
  completedPages: number;
  succeeded: number;
  failed: number;
  storiesNewTotal: number;
  reelsSnapshottedTotal: number;
  activeCitiesMap: Map<string, string>;
  failures: Array<{ pageId: string; cityName: string; error: string }>;
  warnings: Array<{ pageId: string; cityName: string; warning: string }>;
}

const globalSyncStore = globalThis as unknown as {
  __pagetrackerSyncState?: InternalSyncState;
};

function getInternalState(): InternalSyncState {
  if (!globalSyncStore.__pagetrackerSyncState) {
    globalSyncStore.__pagetrackerSyncState = {
      jobId: null,
      status: "idle",
      mode: "daily_live",
      triggeredBy: null,
      startedAtMs: null,
      finishedAtMs: null,
      totalPages: 0,
      completedPages: 0,
      succeeded: 0,
      failed: 0,
      storiesNewTotal: 0,
      reelsSnapshottedTotal: 0,
      activeCitiesMap: new Map(),
      failures: [],
      warnings: [],
    };
  }
  return globalSyncStore.__pagetrackerSyncState;
}

function buildSnapshot(
  state: InternalSyncState,
  dbLastSyncIso?: string | null
): SyncJobSnapshot {
  const now = Date.now();
  const isRunning = state.status === "running";
  const elapsedMs =
    isRunning && state.startedAtMs !== null
      ? Math.max(0, now - state.startedAtMs)
      : state.startedAtMs !== null && state.finishedAtMs !== null
        ? Math.max(0, state.finishedAtMs - state.startedAtMs)
        : 0;

  const durationMs =
    state.startedAtMs !== null && state.finishedAtMs !== null
      ? Math.max(0, state.finishedAtMs - state.startedAtMs)
      : null;

  const cooldownRemainingSeconds =
    !isRunning && state.finishedAtMs !== null
      ? Math.max(
          0,
          Math.ceil(
            (MANUAL_SYNC_COOLDOWN_SECONDS * 1000 - (now - state.finishedAtMs)) /
              1000
          )
        )
      : 0;

  const finishedIso =
    state.finishedAtMs !== null
      ? new Date(state.finishedAtMs).toISOString()
      : null;

  let lastSyncedAt = finishedIso;
  if (dbLastSyncIso) {
    if (
      !lastSyncedAt ||
      new Date(dbLastSyncIso).getTime() > new Date(lastSyncedAt).getTime()
    ) {
      lastSyncedAt = dbLastSyncIso;
    }
  }

  const percent =
    state.totalPages > 0
      ? Math.min(100, Math.round((state.completedPages / state.totalPages) * 100))
      : state.status === "completed"
        ? 100
        : 0;

  return {
    jobId: state.jobId,
    status: state.status,
    mode: state.mode,
    triggeredBy: state.triggeredBy,
    startedAt:
      state.startedAtMs !== null
        ? new Date(state.startedAtMs).toISOString()
        : null,
    finishedAt: finishedIso,
    lastSyncedAt,
    elapsedMs,
    durationMs,
    totalPages: state.totalPages,
    completedPages: state.completedPages,
    succeeded: state.succeeded,
    failed: state.failed,
    storiesNewTotal: state.storiesNewTotal,
    reelsSnapshottedTotal: state.reelsSnapshottedTotal,
    activeCities: Array.from(state.activeCitiesMap.values()),
    failures: [...state.failures],
    warnings: [...state.warnings],
    cooldownSeconds: MANUAL_SYNC_COOLDOWN_SECONDS,
    cooldownRemainingSeconds,
    percent,
  };
}

/**
 * Reads the current live sync job state plus the most recent `last_sync_at` across connected pages.
 */
export async function getManualSyncStatus(): Promise<SyncJobSnapshot> {
  const state = getInternalState();
  let latestDbSync: string | null = null;
  try {
    const pages = await listPagesSafe(SYSTEM_CTX);
    for (const p of pages) {
      if (p.last_sync_at) {
        if (
          !latestDbSync ||
          new Date(p.last_sync_at).getTime() > new Date(latestDbSync).getTime()
        ) {
          latestDbSync = p.last_sync_at;
        }
      }
    }
  } catch {
    // Keep in-memory timestamp if DB check is momentarily unavailable
  }
  return buildSnapshot(state, latestDbSync);
}

export type StartSyncOutcome =
  | { kind: "started"; state: SyncJobSnapshot }
  | { kind: "already_running"; state: SyncJobSnapshot }
  | { kind: "cooldown"; state: SyncJobSnapshot };

/**
 * Starts a non-blocking single-flight sync across all active connected Instagram pages.
 * - Duplicate taps while running attach to the active job (zero duplicate Meta calls).
 * - Taps within the 60s soft cooldown return `cooldown` unless `force: true`.
 */
export async function startManualSyncJob(params: {
  triggeredBy: string;
  actorId?: string | null;
  ipAddress?: string | null;
  mode?: SyncMode;
  force?: boolean;
}): Promise<StartSyncOutcome> {
  const state = getInternalState();
  const mode: SyncMode = params.mode ?? "daily_live";

  if (state.status === "running") {
    return { kind: "already_running", state: buildSnapshot(state) };
  }

  const now = Date.now();
  if (
    !params.force &&
    state.finishedAtMs !== null &&
    now - state.finishedAtMs < MANUAL_SYNC_COOLDOWN_SECONDS * 1000
  ) {
    return { kind: "cooldown", state: buildSnapshot(state) };
  }

  const pages = await listPagesSafe(SYSTEM_CTX);
  const targets = pages.filter((p) => p.status === "active" && p.is_connected);

  const jobId = randomUUID();
  state.jobId = jobId;
  state.status = "running";
  state.mode = mode;
  state.triggeredBy = params.triggeredBy;
  state.startedAtMs = now;
  state.finishedAtMs = null;
  state.totalPages = targets.length;
  state.completedPages = 0;
  state.succeeded = 0;
  state.failed = 0;
  state.storiesNewTotal = 0;
  state.reelsSnapshottedTotal = 0;
  state.activeCitiesMap.clear();
  state.failures = [];
  state.warnings = [];

  // Fire-and-forget worker inside the Node server so HTTP responds immediately (202 Accepted)
  void (async () => {
    try {
      const summary = await runHourlySyncJob({
        mode,
        jobName: mode === "daily_live" ? "sync-manual-live" : "sync-manual-full",
        onPageStart: (pageId, cityName) => {
          state.activeCitiesMap.set(pageId, cityName);
        },
        onPageComplete: (res: PageSyncResult, completed, total) => {
          state.activeCitiesMap.delete(res.pageId);
          state.totalPages = total;
          state.completedPages = completed;
          if (res.ok) {
            state.succeeded++;
            state.storiesNewTotal += res.storiesNew;
            state.reelsSnapshottedTotal += res.reelsSnapshotted;
            if (res.error) {
              state.warnings.push({
                pageId: res.pageId,
                cityName: res.cityName,
                warning: res.error,
              });
            }
          } else {
            state.failed++;
            state.failures.push({
              pageId: res.pageId,
              cityName: res.cityName,
              error: res.error || "Sync failed",
            });
          }
        },
      });

      state.finishedAtMs = Date.now();
      state.activeCitiesMap.clear();
      state.status =
        summary.failed > 0 && summary.succeeded === 0 ? "failed" : "completed";

      const durationSec = (
        Math.max(0, state.finishedAtMs - (state.startedAtMs ?? state.finishedAtMs)) /
        1000
      ).toFixed(1);

      await recordAuditLog(
        { role: "admin", userId: params.actorId ?? null },
        {
          actor_id: params.actorId ?? null,
          actor_email: params.triggeredBy,
          action: "sync.manual_live",
          target_type: "fleet",
          target_id: jobId,
          summary: `Manual ${mode === "daily_live" ? "live" : "full"} sync completed in ${durationSec}s: ${summary.succeeded}/${summary.totalProcessed} pages synced (${state.storiesNewTotal} new stories, ${state.reelsSnapshottedTotal} reel views refreshed, ${summary.failed} failed).`,
          ip_address: params.ipAddress ?? null,
          ok: summary.failed === 0,
        }
      );
    } catch (err) {
      state.finishedAtMs = Date.now();
      state.activeCitiesMap.clear();
      state.status = "failed";
      state.failures.push({
        pageId: "fleet",
        cityName: "Fleet Sync",
        error: err instanceof Error ? err.message : "Unexpected sync failure",
      });
    }
  })();

  return { kind: "started", state: buildSnapshot(state) };
}
