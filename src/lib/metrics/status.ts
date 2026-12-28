import type { DailyRecord, DailyStatus, SyncLog, TokenLog } from "@/lib/db/types";

/**
 * Determines the daily compliance status for a page:
 * - incomplete: sync data for that day is unreliable (sync failures, token issues, or zero successful syncs)
 *   NOTE: incomplete days MUST NEVER count against a page team's completion percentage.
 * - complete: stories_count >= story_min AND reels_count >= reel_min
 * - partial: at least 1 story OR 1 reel posted, but target not met
 * - missed: 0 stories AND 0 reels posted (with reliable sync data)
 */
export function computeDailyStatus(params: {
  storiesCount: number;
  reelsCount: number;
  postsCount?: number;
  storyMin: number;
  reelMin: number;
  postMin?: number;
  isSyncUnreliable: boolean;
}): DailyStatus {
  const {
    storiesCount,
    reelsCount,
    postsCount = 0,
    storyMin,
    reelMin,
    postMin = 0,
    isSyncUnreliable,
  } = params;

  // Even if sync had intermittent errors, if we ALREADY observed enough items to meet the full target,
  // the page demonstrably met its daily minimum.
  // Optional Posts/Carousels minimum (default 0) never blocks completion unless explicitly > 0.
  const postsMet = postMin <= 0 || postsCount >= postMin;
  if (storiesCount >= storyMin && reelsCount >= reelMin && postsMet) {
    return "complete";
  }

  if (isSyncUnreliable) {
    return "incomplete";
  }

  if (storiesCount > 0 || reelsCount > 0 || postsCount > 0) {
    return "partial";
  }

  return "missed";
}

/**
 * Inspects sync_logs and token_logs overlapping the day window (plus grace period)
 * to determine if tracking data for that day should be flagged unreliable -> `incomplete`.
 */
export function assessSyncReliabilityForDay(params: {
  pageStatus: "active" | "paused" | "error";
  isConnected: boolean;
  dayStartUtc: Date;
  dayGraceEndUtc: Date;
  syncLogs: SyncLog[];
  tokenLogs: TokenLog[];
}): { unreliable: boolean; reason: string | null } {
  const { pageStatus, isConnected, dayStartUtc, dayGraceEndUtc, syncLogs, tokenLogs } = params;

  if (!isConnected) {
    return { unreliable: true, reason: "Account not connected during this window" };
  }
  if (pageStatus === "paused") {
    return { unreliable: true, reason: "Account was paused" };
  }

  const startMs = dayStartUtc.getTime();
  const endMs = dayGraceEndUtc.getTime();

  const windowSyncs = syncLogs.filter((l) => {
    const t = new Date(l.started_at).getTime();
    return t >= startMs && t <= endMs;
  });

  const windowTokenFails = tokenLogs.filter((l) => {
    const t = new Date(l.at).getTime();
    return l.action === "fail" && t >= startMs && t <= endMs;
  });

  if (windowTokenFails.length > 0) {
    return {
      unreliable: true,
      reason: windowTokenFails[0].detail ?? "Token failure during day window",
    };
  }

  if (windowSyncs.length === 0) {
    return { unreliable: true, reason: "No sync runs recorded for this day" };
  }

  const okCount = windowSyncs.filter((l) => l.ok).length;
  const failCount = windowSyncs.length - okCount;

  // If zero successful syncs, or >= 40% failed, or no successful sync occurred near/after day close
  if (okCount === 0) {
    return { unreliable: true, reason: "All sync attempts failed" };
  }
  if (failCount >= 3 && failCount / windowSyncs.length >= 0.4) {
    return {
      unreliable: true,
      reason: `${failCount}/${windowSyncs.length} sync runs failed`,
    };
  }

  return { unreliable: false, reason: null };
}

export interface ComplianceSummary {
  daysComplete: number;
  daysPartial: number;
  daysMissed: number;
  daysIncomplete: number;
  countableDays: number; // complete + partial + missed (excludes incomplete!)
  completionPct: number | null; // null if countableDays === 0
  totalStories: number;
  totalReels: number;
}

/**
 * Aggregates daily records into compliance KPIs.
 * Strictly excludes `incomplete` days from the completion percentage denominator.
 */
export function summarizeCompliance(records: DailyRecord[]): ComplianceSummary {
  let daysComplete = 0;
  let daysPartial = 0;
  let daysMissed = 0;
  let daysIncomplete = 0;
  let totalStories = 0;
  let totalReels = 0;

  for (const r of records) {
    totalStories += r.stories_count;
    totalReels += r.reels_count;
    if (r.status === "complete") daysComplete++;
    else if (r.status === "partial") daysPartial++;
    else if (r.status === "missed") daysMissed++;
    else daysIncomplete++;
  }

  const countableDays = daysComplete + daysPartial + daysMissed;
  const completionPct =
    countableDays > 0
      ? Math.round((daysComplete / countableDays) * 1000) / 10
      : null;

  return {
    daysComplete,
    daysPartial,
    daysMissed,
    daysIncomplete,
    countableDays,
    completionPct,
    totalStories,
    totalReels,
  };
}
