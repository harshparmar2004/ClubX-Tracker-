import {
  getAppConfigPublic,
  listDailyRecords,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
  listSyncLogs,
  listTokenLogs,
  raiseAlertIfEnabled,
  saveDailyRecord,
  type AccessContext,
} from "@/lib/db/repository";
import type { DailyRecord, PageSafe } from "@/lib/db/types";
import { buildLatestSnapshotMap } from "@/lib/metrics/analytics";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  assessSyncReliabilityForDay,
  computeDailyStatus,
} from "@/lib/metrics/status";
import {
  addDaysToDateKey,
  getDayComplianceWindowUtc,
  isDayPastGraceWindow,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";
import { runCloseMonthJob } from "./close-month";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

export interface ComputedDaySnapshot {
  storiesCount: number;
  reelsCount: number;
  postsCount: number;
  carouselsCount: number;
  singlePostsCount: number;
  storyMin: number;
  reelMin: number;
  postMin: number;
  reelViewsThatDay: number | null;
  status: DailyRecord["status"];
  storyIds: string[];
  reelIds: string[];
  postIds: string[];
  unreliableReason: string | null;
}

/**
 * Computes the compliance numbers and status for a single (page, dateKey) window
 * in the configured timezone, using persisted stories, reels, carousels/posts, snapshots, and sync/token logs.
 */
export async function computeDayForPage(params: {
  page: PageSafe;
  dateKey: string;
  timeZone: string;
  dailyCutoffHour?: number;
  hardDeadlineTime?: string | null;
  graceHours: number;
  defaultStoryMin: number;
  defaultReelMin: number;
  defaultPostMin?: number;
  isLiveToday?: boolean;
}): Promise<ComputedDaySnapshot> {
  const {
    page,
    dateKey,
    timeZone,
    dailyCutoffHour = 24,
    hardDeadlineTime,
    graceHours,
    defaultStoryMin,
    defaultReelMin,
    defaultPostMin = 0,
    isLiveToday,
  } = params;

  const { start, cutoff: end } = getDayComplianceWindowUtc(
    dateKey,
    timeZone,
    dailyCutoffHour,
    hardDeadlineTime
  );
  const graceEnd = new Date(end.getTime() + graceHours * 3_600_000);

  const [stories, allDayMedia, syncLogs, tokenLogs] = await Promise.all([
    listStories(SYSTEM_CTX, {
      pageId: page.id,
      sinceIso: start.toISOString(),
      untilIso: end.toISOString(),
    }),
    listMedia(SYSTEM_CTX, {
      pageId: page.id,
      sinceIso: start.toISOString(),
      untilIso: end.toISOString(),
    }),
    listSyncLogs(SYSTEM_CTX, {
      pageId: page.id,
      sinceIso: start.toISOString(),
    }),
    listTokenLogs(SYSTEM_CTX, {
      pageId: page.id,
      sinceIso: start.toISOString(),
    }),
  ]);

  const trackableMedia = allDayMedia.filter(isTrackableFeedMedia);
  const reels = trackableMedia.filter((m) => classifyContentKind(m) === "reel");
  const carousels = trackableMedia.filter(
    (m) => classifyContentKind(m) === "carousel"
  );
  const singlePosts = trackableMedia.filter(
    (m) => classifyContentKind(m) === "post"
  );
  const feedPosts = [...carousels, ...singlePosts];

  const reelIds = reels.map((r) => r.id);
  const postIds = feedPosts.map((p) => p.id);
  const allMediaIds = [...reelIds, ...postIds];
  const snapshots =
    allMediaIds.length > 0
      ? await listMediaSnapshots(SYSTEM_CTX, { mediaIds: allMediaIds })
      : [];
  const latestMap = buildLatestSnapshotMap(snapshots);

  let viewsSum = 0;
  let hasViewData = false;
  for (const id of allMediaIds) {
    const snap = latestMap.get(id);
    if (snap && snap.views !== null) {
      viewsSum += snap.views;
      hasViewData = true;
    }
  }

  const storyMin = page.story_min ?? defaultStoryMin;
  const reelMin = page.reel_min ?? defaultReelMin;
  const postMin = page.post_min ?? defaultPostMin;

  let unreliable = false;
  let unreliableReason: string | null = null;

  if (isLiveToday) {
    // Today is still in progress: only mark incomplete if account is currently errored or disconnected
    if (!page.is_connected || page.status === "error") {
      unreliable = true;
      unreliableReason = page.last_error ?? "Account error or disconnected";
    }
  } else {
    const reliability = assessSyncReliabilityForDay({
      pageStatus: page.status,
      isConnected: page.is_connected,
      dayStartUtc: start,
      dayGraceEndUtc: graceEnd,
      syncLogs,
      tokenLogs,
    });
    unreliable = reliability.unreliable;
    unreliableReason = reliability.reason;

    // On-demand / hybrid sync deployments (or localhost) may not have a cron sync inside every day's window.
    // When there were NO token failures and the page is connected & active:
    // - If real stories/reels/posts were posted, NEVER hide them as `incomplete` -> evaluate as `partial`/`complete`.
    // - If 0 items were posted AFTER the page was onboarded AND a successful sync ran after day cutoff,
    //   we confirmed nothing was posted -> evaluate as `missed` (red, 0%).
    const noWindowSyncOnly =
      unreliable &&
      unreliableReason === "No sync runs recorded for this day" &&
      page.is_connected &&
      page.status === "active";
    if (noWindowSyncOnly) {
      const hasAnyActivity =
        stories.length > 0 || reels.length > 0 || feedPosts.length > 0;
      const createdDateKey = page.created_at
        ? toDateKeyInTimezone(page.created_at, timeZone)
        : dateKey;
      const syncedAfterCutoff =
        page.last_sync_at !== null &&
        new Date(page.last_sync_at).getTime() >= end.getTime();
      if (hasAnyActivity || (dateKey >= createdDateKey && syncedAfterCutoff)) {
        unreliable = false;
        unreliableReason = null;
      }
    }
  }

  const status = computeDailyStatus({
    storiesCount: stories.length,
    reelsCount: reels.length,
    postsCount: feedPosts.length,
    storyMin,
    reelMin,
    postMin,
    isSyncUnreliable: unreliable,
  });

  return {
    storiesCount: stories.length,
    reelsCount: reels.length,
    postsCount: feedPosts.length,
    carouselsCount: carousels.length,
    singlePostsCount: singlePosts.length,
    storyMin,
    reelMin,
    postMin,
    reelViewsThatDay:
      allMediaIds.length === 0 ? null : hasViewData ? viewsSum : null,
    status,
    storyIds: stories.map((s) => s.id),
    reelIds,
    postIds,
    unreliableReason,
  };
}

/**
 * Hourly Day-Close Job:
 * Checks yesterday (and up to 2 days back in case cron missed a run) for every page.
 * Once a day has passed midnight + `day_grace_hours` in the configured timezone,
 * writes the permanently locked `daily_records` row (if not already locked).
 * Raises `missed_day` alert if status is `missed` or `partial` (never for `incomplete`!).
 */
export async function runCloseDayJob(now = new Date()): Promise<{
  ranAt: string;
  timezone: string;
  graceHours: number;
  lockedCount: number;
  skippedAlreadyLocked: number;
  monthlyClosed?: {
    targetYear: number;
    targetMonth: number;
    lockedCount: number;
  } | null;
  details: Array<{
    pageId: string;
    cityName: string;
    date: string;
    status: DailyRecord["status"];
  }>;
}> {
  const config = await getAppConfigPublic(SYSTEM_CTX);
  const pages = await listPagesSafe(SYSTEM_CTX);
  const todayKey = toDateKeyInTimezone(now, config.timezone);

  // Check up to 7 days back AND today (so weekends / paused crons never leave unclosed gaps,
  // and when daily_cutoff_hour < 24, e.g. 10:00 PM IST, today locks right at 10:00 PM!)
  const candidateDates = [
    addDaysToDateKey(todayKey, -7),
    addDaysToDateKey(todayKey, -6),
    addDaysToDateKey(todayKey, -5),
    addDaysToDateKey(todayKey, -4),
    addDaysToDateKey(todayKey, -3),
    addDaysToDateKey(todayKey, -2),
    addDaysToDateKey(todayKey, -1),
    todayKey,
  ].filter((d) =>
    isDayPastGraceWindow(
      d,
      config.timezone,
      config.day_grace_hours,
      now,
      config.daily_cutoff_hour,
      config.manager_review_time
    )
  );

  if (candidateDates.length === 0) {
    return {
      ranAt: now.toISOString(),
      timezone: config.timezone,
      graceHours: config.day_grace_hours,
      lockedCount: 0,
      skippedAlreadyLocked: 0,
      details: [],
    };
  }

  const existingRecords = await listDailyRecords(SYSTEM_CTX, {
    startDate: candidateDates[0],
    endDate: candidateDates[candidateDates.length - 1],
  });
  const lockedKeySet = new Set(
    existingRecords
      .filter((r) => r.locked_at !== null)
      .map((r) => `${r.page_id}:${r.date}`)
  );

  let lockedCount = 0;
  let skippedAlreadyLocked = 0;
  const details: Array<{
    pageId: string;
    cityName: string;
    date: string;
    status: DailyRecord["status"];
  }> = [];

  for (const page of pages) {
    if (page.status === "paused") continue;
    const createdDateKey = page.created_at
      ? toDateKeyInTimezone(page.created_at, config.timezone)
      : todayKey;

    for (const dateKey of candidateDates) {
      if (dateKey < createdDateKey) continue;
      if (lockedKeySet.has(`${page.id}:${dateKey}`)) {
        skippedAlreadyLocked++;
        continue;
      }

      const computed = await computeDayForPage({
        page,
        dateKey,
        timeZone: config.timezone,
        dailyCutoffHour: config.daily_cutoff_hour,
        hardDeadlineTime: config.manager_review_time,
        graceHours: config.day_grace_hours,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
      });

      const saved = await saveDailyRecord(SYSTEM_CTX, {
        page_id: page.id,
        date: dateKey,
        stories_count: computed.storiesCount,
        reels_count: computed.reelsCount,
        story_min: computed.storyMin,
        reel_min: computed.reelMin,
        reel_views_that_day: computed.reelViewsThatDay,
        status: computed.status,
        story_ids: computed.storyIds,
        reel_ids: computed.reelIds,
        locked_at: now.toISOString(),
      });

      lockedCount++;
      details.push({
        pageId: page.id,
        cityName: page.city_name,
        date: dateKey,
        status: saved.status,
      });

      // Raise alert for missed or partial days (NEVER for incomplete days!)
      if (saved.status === "missed" || saved.status === "partial") {
        await raiseAlertIfEnabled(SYSTEM_CTX, {
          page_id: page.id,
          type: "missed_day",
          message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} ${saved.status === "missed" ? "missed" : "fell short of"} daily minimum on ${dateKey} (${saved.stories_count}/${saved.story_min} stories, ${saved.reels_count}/${saved.reel_min} reels).`,
        });
      }
    }
  }

  // Also auto-lock the previous completed monthly cycle once past its grace window
  let monthlyClosed: {
    targetYear: number;
    targetMonth: number;
    lockedCount: number;
  } | null = null;
  try {
    const mRes = await runCloseMonthJob(now);
    if (mRes.lockedCount > 0) {
      monthlyClosed = {
        targetYear: mRes.targetYear,
        targetMonth: mRes.targetMonth,
        lockedCount: mRes.lockedCount,
      };
    }
  } catch {
    // Non-fatal: day close results still succeed even if monthly close retries on next run
  }

  return {
    ranAt: now.toISOString(),
    timezone: config.timezone,
    graceHours: config.day_grace_hours,
    lockedCount,
    skippedAlreadyLocked,
    monthlyClosed,
    details,
  };
}
