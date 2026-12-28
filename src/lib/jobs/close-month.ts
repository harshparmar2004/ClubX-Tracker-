import {
  getAppConfigPublic,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listMonthlySnapshots,
  listPagesSafe,
  listStories,
  saveMonthlySnapshot,
  type AccessContext,
} from "@/lib/db/repository";
import type {
  DailyRecord,
  FollowerSnapshot,
  MediaItem,
  MediaSnapshot,
  MonthlySnapshot,
  PageSafe,
  Story,
} from "@/lib/db/types";
import { computeMonthlyReelViews } from "@/lib/metrics/analytics";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import { summarizeCompliance } from "@/lib/metrics/status";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  type MonthlyCycleWindow,
} from "@/lib/metrics/timezone";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

/**
 * Pure calculation of a page's frozen month-end snapshot for a closed cycle.
 * Uses ONLY snapshots captured before `cycle.endUtc` for `month_end_reel_views`
 * and `month_end_reach` so Year-over-Year comparisons stay apples-to-apples forever,
 * even when older reels continue gaining late views months later.
 */
export function computeMonthEndSnapshotForPage(params: {
  page: PageSafe;
  cycle: MonthlyCycleWindow;
  dailyRecords: DailyRecord[];
  stories: Story[];
  reels: MediaItem[];
  mediaSnapshots: MediaSnapshot[];
  followerSnapshots: FollowerSnapshot[];
  lockedAtIso: string;
}): Omit<MonthlySnapshot, "id" | "created_at" | "updated_at"> {
  const {
    page,
    cycle,
    dailyRecords,
    stories,
    reels,
    mediaSnapshots,
    followerSnapshots,
    lockedAtIso,
  } = params;

  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  const cycleRecords = dailyRecords.filter(
    (r) =>
      r.page_id === page.id &&
      r.date >= cycle.startDateKey &&
      r.date <= cycle.endDateKey
  );
  const compliance = summarizeCompliance(cycleRecords);

  const pageStoriesInCycle = stories.filter((s) => {
    if (s.page_id !== page.id) return false;
    const t = new Date(s.posted_at).getTime();
    return t >= startMs && t < endMs;
  });

  const pageReels = reels.filter(
    (m) => m.page_id === page.id && isTrackableFeedMedia(m)
  );
  const pageReelIds = new Set(pageReels.map((r) => r.id));
  const pageSnapshots = mediaSnapshots.filter((s) => pageReelIds.has(s.media_id));

  // Snapshots captured before cycle end (frozen month-end boundary)
  const snapsByMedia = new Map<string, MediaSnapshot[]>();
  for (const s of pageSnapshots) {
    const arr = snapsByMedia.get(s.media_id) ?? [];
    arr.push(s);
    snapsByMedia.set(s.media_id, arr);
  }
  for (const arr of snapsByMedia.values()) {
    arr.sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  }

  let reelsPublishedInCycle = 0;
  let monthEndViewsSum = 0;
  let hasMonthEndViews = false;
  let monthEndReachSum = 0;
  let hasMonthEndReach = false;

  for (const reel of pageReels) {
    const postedMs = new Date(reel.posted_at).getTime();
    if (postedMs < startMs || postedMs >= endMs) continue;
    if (classifyContentKind(reel) === "reel") {
      reelsPublishedInCycle++;
    }

    const list = snapsByMedia.get(reel.id) ?? [];
    const beforeEnd = list.filter(
      (s) => new Date(s.captured_at).getTime() < endMs
    );
    const viewCandidates = (beforeEnd.length > 0 ? beforeEnd : list).filter(
      (s) => s.views !== null
    );
    const reachCandidates = (beforeEnd.length > 0 ? beforeEnd : list).filter(
      (s) => s.reach !== null
    );

    const latestViewSnap =
      viewCandidates.length > 0
        ? viewCandidates[viewCandidates.length - 1]
        : null;
    if (latestViewSnap && latestViewSnap.views !== null) {
      monthEndViewsSum += latestViewSnap.views;
      hasMonthEndViews = true;
    }

    const latestReachSnap =
      reachCandidates.length > 0
        ? reachCandidates[reachCandidates.length - 1]
        : null;
    if (latestReachSnap && latestReachSnap.reach !== null) {
      monthEndReachSum += latestReachSnap.reach;
      hasMonthEndReach = true;
    }
  }

  // Snapshot delta gained during this month across ALL reels (incl. older reels!)
  const viewsData = computeMonthlyReelViews({
    reels: pageReels,
    snapshots: pageSnapshots,
    cycle,
  });

  // Follower gain across this cycle
  const fSnaps = followerSnapshots
    .filter((f) => f.page_id === page.id && f.followers_count !== null)
    .sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  const inCycleF = fSnaps.filter((s) => {
    const t = new Date(s.captured_at).getTime();
    return t >= startMs && t < endMs;
  });
  const preCycleF = fSnaps.filter(
    (s) => new Date(s.captured_at).getTime() < startMs
  );

  let followersStart: number | null = null;
  let followersEnd: number | null = null;
  let followersGained: number | null = null;

  if (inCycleF.length > 0) {
    const latest = inCycleF[inCycleF.length - 1];
    const baseline =
      preCycleF.length > 0 ? preCycleF[preCycleF.length - 1] : inCycleF[0];
    followersStart = baseline.followers_count;
    followersEnd = latest.followers_count;
    if (followersStart !== null && followersEnd !== null) {
      followersGained = followersEnd - followersStart;
    }
  }

  return {
    page_id: page.id,
    year: cycle.year,
    month: cycle.month,
    cycle_start: cycle.startDateKey,
    cycle_end: cycle.endDateKey,
    reels_published: Math.max(compliance.totalReels, reelsPublishedInCycle),
    stories_published: Math.max(
      compliance.totalStories,
      pageStoriesInCycle.length
    ),
    month_end_reel_views: hasMonthEndViews ? monthEndViewsSum : null,
    month_end_views_gained: viewsData.cycleViewsGained,
    month_end_reach: hasMonthEndReach ? monthEndReachSum : null,
    followers_start: followersStart,
    followers_end: followersEnd,
    followers_gained: followersGained,
    days_complete: compliance.daysComplete,
    days_partial: compliance.daysPartial,
    days_missed: compliance.daysMissed,
    days_incomplete: compliance.daysIncomplete,
    completion_pct: compliance.completionPct,
    locked_at: lockedAtIso,
  };
}

/**
 * Locks the previous completed monthly cycle into `monthly_snapshots` once the
 * cycle end + grace window has passed, so every month is permanently archived
 * for apples-to-apples Year-over-Year comparisons.
 */
export async function runCloseMonthJob(
  now = new Date(),
  options?: { year?: number; month?: number; allowBackfill?: boolean }
): Promise<{
  ranAt: string;
  targetYear: number;
  targetMonth: number;
  lockedCount: number;
  skippedAlreadyLocked: number;
  notReadyYet: boolean;
}> {
  const config = await getAppConfigPublic(SYSTEM_CTX);
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  let targetYear: number;
  let targetMonth: number;

  if (options?.year && options?.month) {
    targetYear = options.year;
    targetMonth = options.month;
  } else {
    targetMonth = activeCycle.month === 1 ? 12 : activeCycle.month - 1;
    targetYear = activeCycle.month === 1 ? activeCycle.year - 1 : activeCycle.year;
  }

  const targetCycle = getCycleWindowForMonth(
    targetYear,
    targetMonth,
    config.month_start_day,
    config.timezone,
    now
  );

  // Wait until cycle end + grace window before locking (unless explicit admin backfill)
  const readyAtMs =
    targetCycle.endUtc.getTime() + config.day_grace_hours * 3_600_000;
  if (!options?.allowBackfill && now.getTime() < readyAtMs) {
    return {
      ranAt: now.toISOString(),
      targetYear,
      targetMonth,
      lockedCount: 0,
      skippedAlreadyLocked: 0,
      notReadyYet: true,
    };
  }

  const [pages, existing, dailyRecords, stories, reels, mediaSnapshots, followerSnapshots] =
    await Promise.all([
      listPagesSafe(SYSTEM_CTX),
      listMonthlySnapshots(SYSTEM_CTX, { year: targetYear, month: targetMonth }),
      listDailyRecords(SYSTEM_CTX, {
        startDate: targetCycle.startDateKey,
        endDate: targetCycle.endDateKey,
      }),
      listStories(SYSTEM_CTX, {
        sinceIso: targetCycle.startUtc.toISOString(),
        untilIso: targetCycle.endUtc.toISOString(),
      }),
      listMedia(SYSTEM_CTX),
      listMediaSnapshots(SYSTEM_CTX),
      listFollowerSnapshots(SYSTEM_CTX),
    ]);

  const lockedPageIds = new Set(existing.map((e) => e.page_id));
  let lockedCount = 0;
  let skippedAlreadyLocked = 0;
  const lockedAtIso = now.toISOString();

  for (const page of pages) {
    if (page.status === "paused") continue;
    if (lockedPageIds.has(page.id) && !options?.allowBackfill) {
      skippedAlreadyLocked++;
      continue;
    }

    const computed = computeMonthEndSnapshotForPage({
      page,
      cycle: targetCycle,
      dailyRecords,
      stories,
      reels,
      mediaSnapshots,
      followerSnapshots,
      lockedAtIso,
    });

    await saveMonthlySnapshot(SYSTEM_CTX, computed, {
      allowBackfill: options?.allowBackfill,
    });
    lockedCount++;
  }

  return {
    ranAt: now.toISOString(),
    targetYear,
    targetMonth,
    lockedCount,
    skippedAlreadyLocked,
    notReadyYet: false,
  };
}
