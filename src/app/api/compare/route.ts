import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listMonthlySnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import { computeDayForPage } from "@/lib/jobs/close-day";
import { ensureDeadlineSchedulerStarted } from "@/lib/jobs/deadline-scheduler";
import {
  buildLatestSnapshotMap,
  computeMonthlyReelViews,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import { summarizeCompliance } from "@/lib/metrics/status";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getCycleWindowForMonth,
  getDailyDeadlineState,
  getZonedMidnightUtc,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export type CompareRange = "day" | "today" | "7d" | "month" | "all";

function computeWorkPct(
  stories: number,
  storyMin: number,
  reels: number,
  reelMin: number
): number {
  const total = storyMin + reelMin;
  if (total <= 0) return 100;
  const done = Math.min(stories, storyMin) + Math.min(reels, reelMin);
  return Math.round((done / total) * 100);
}

function assignDenseRanks<T>(
  items: T[],
  getVal: (item: T) => number | null,
  lowerIsBetter = false
): Map<T, number | null> {
  const valid = items
    .map((item) => ({ item, val: getVal(item) }))
    .filter((x): x is { item: T; val: number } => x.val !== null)
    .sort((a, b) => (lowerIsBetter ? a.val - b.val : b.val - a.val));

  const map = new Map<T, number | null>();
  for (const item of items) map.set(item, null);

  let currentRank = 0;
  let prevVal: number | null = null;
  for (let i = 0; i < valid.length; i++) {
    const entry = valid[i];
    if (prevVal === null || entry.val !== prevVal) {
      currentRank = i + 1;
      prevVal = entry.val;
    }
    map.set(entry.item, currentRank);
  }
  return map;
}

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  ensureDeadlineSchedulerStarted();

  const [
    config,
    pages,
    allStories,
    allMedia,
    allSnapshots,
    followerSnapshots,
    allDailyRecords,
    allMonthlySnapshots,
  ] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
    listFollowerSnapshots(auth.ctx),
    listDailyRecords(auth.ctx),
    listMonthlySnapshots(auth.ctx),
  ]);

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const url = new URL(request.url);
  const rawRange = url.searchParams.get("range") || "month";
  const range: CompareRange =
    rawRange === "day" ||
    rawRange === "today" ||
    rawRange === "7d" ||
    rawRange === "month" ||
    rawRange === "all"
      ? rawRange
      : "month";

  const requestedDate = url.searchParams.get("date");
  const selectedDateKey =
    requestedDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) &&
    requestedDate <= todayKey
      ? requestedDate
      : todayKey;

  const rawYear = Number(url.searchParams.get("year") || activeCycle.year);
  const rawMonth = Number(url.searchParams.get("month") || activeCycle.month);
  const year =
    Number.isFinite(rawYear) && rawYear >= 2020 && rawYear <= 2035
      ? Math.round(rawYear)
      : activeCycle.year;
  const month =
    Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12
      ? Math.round(rawMonth)
      : activeCycle.month;

  const selectedCycle = getCycleWindowForMonth(
    year,
    month,
    config.month_start_day,
    config.timezone,
    now
  );

  // Determine exact [startDateKey, endDateKey] for metrics AND [chartStartKey, chartEndKey] for visual trends
  let startDateKey: string;
  let endDateKey: string;
  let rangeLabel: string;
  let startUtc: Date;
  let endUtc: Date;
  let includeTodayInRecords = true;

  if (range === "day" || range === "today") {
    const dk = range === "today" ? todayKey : selectedDateKey;
    startDateKey = dk;
    endDateKey = dk;
    rangeLabel = dk === todayKey ? `Today (${dk})` : `Daily (${dk})`;
    startUtc = getZonedMidnightUtc(dk, config.timezone);
    endUtc = getZonedMidnightUtc(addDaysToDateKey(dk, 1), config.timezone);
    includeTodayInRecords = dk === todayKey;
  } else if (range === "7d") {
    startDateKey = addDaysToDateKey(todayKey, -6);
    endDateKey = todayKey;
    rangeLabel = `Last 7 Days (${startDateKey.slice(5)} to ${todayKey.slice(5)})`;
    startUtc = getZonedMidnightUtc(startDateKey, config.timezone);
    endUtc = getZonedMidnightUtc(addDaysToDateKey(todayKey, 1), config.timezone);
  } else if (range === "all") {
    const candidateStarts: string[] = [addDaysToDateKey(todayKey, -29)];
    for (const p of pages) {
      if (p.created_at) {
        candidateStarts.push(toDateKeyInTimezone(p.created_at, config.timezone));
      }
    }
    for (const r of allDailyRecords) candidateStarts.push(r.date);
    for (const m of allMedia) {
      if (m.posted_at) {
        candidateStarts.push(toDateKeyInTimezone(m.posted_at, config.timezone));
      }
    }
    candidateStarts.sort();
    startDateKey = candidateStarts[0] || activeCycle.startDateKey;
    endDateKey = todayKey;
    rangeLabel = `All Time (${startDateKey} to ${todayKey})`;
    startUtc = getZonedMidnightUtc(startDateKey, config.timezone);
    endUtc = getZonedMidnightUtc(addDaysToDateKey(todayKey, 1), config.timezone);
  } else {
    startDateKey = selectedCycle.startDateKey;
    endDateKey =
      selectedCycle.endDateKey > todayKey ? todayKey : selectedCycle.endDateKey;
    rangeLabel = selectedCycle.label;
    startUtc = selectedCycle.startUtc;
    endUtc = selectedCycle.endUtc;
    includeTodayInRecords =
      todayKey >= selectedCycle.startDateKey &&
      todayKey <= selectedCycle.endDateKey;
  }

  // For Daily mode, show a 7-day trend curve ending on the selected day so trends are always visual & useful!
  const chartEndKey = endDateKey > todayKey ? todayKey : endDateKey;
  const chartStartKey =
    range === "day" || range === "today"
      ? addDaysToDateKey(chartEndKey, -6)
      : range === "all" &&
          listDateKeysBetween(startDateKey, chartEndKey).length > 31
        ? addDaysToDateKey(chartEndKey, -30)
        : startDateKey;
  const chartDateKeys =
    chartStartKey <= chartEndKey
      ? listDateKeysBetween(chartStartKey, chartEndKey)
      : [];

  const resolveStartKey =
    chartStartKey < startDateKey ? chartStartKey : startDateKey;
  const resolveEndKey = chartEndKey > endDateKey ? chartEndKey : endDateKey;

  const deadlineToday = getDailyDeadlineState({
    dateKey: todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    now,
  });

  // Resolve effective daily records across the full needed span
  const resolved = resolveEffectiveDailyRecords({
    pages,
    dailyRecords: allDailyRecords,
    stories: allStories,
    media: allMedia,
    snapshots: allSnapshots,
    startDateKey: resolveStartKey,
    endDateKey: resolveEndKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
    includeToday: includeTodayInRecords || resolveEndKey === todayKey,
    cutoffPassedToday: deadlineToday.cutoffPassed,
  });

  // Group follower snapshots per page chronologically
  const followersByPage = new Map<string, typeof followerSnapshots>();
  for (const fs of followerSnapshots) {
    if (fs.followers_count === null) continue;
    const list = followersByPage.get(fs.page_id) ?? [];
    list.push(fs);
    followersByPage.set(fs.page_id, list);
  }
  for (const list of followersByPage.values()) {
    list.sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  }

  const latestSnapMap = buildLatestSnapshotMap(allSnapshots);
  const lockedMonthMap = new Map(
    allMonthlySnapshots.map((ms) => [
      `${ms.page_id}:${ms.year}-${ms.month}`,
      ms,
    ])
  );

  const availableYearsSet = new Set<number>([activeCycle.year]);
  for (const ms of allMonthlySnapshots) availableYearsSet.add(ms.year);
  for (const m of allMedia) {
    if (m.posted_at) {
      availableYearsSet.add(
        Number(toDateKeyInTimezone(m.posted_at, config.timezone).slice(0, 4))
      );
    }
  }
  const availableYears = Array.from(availableYearsSet).sort((a, b) => b - a);

  const startMs = startUtc.getTime();
  const endMs = endUtc.getTime();

  const syntheticCycle = {
    label: rangeLabel,
    year,
    month,
    startDateKey,
    endDateKey: chartEndKey,
    startUtc,
    endUtc,
    totalDays: Math.max(1, listDateKeysBetween(startDateKey, chartEndKey).length),
    elapsedDays: Math.max(
      1,
      listDateKeysBetween(startDateKey, chartEndKey).length
    ),
  };

  // Build per-page comparison row
  const rawRows = await Promise.all(
    pages.map(async (page) => {
      const effectiveStoryMin = page.story_min ?? config.default_story_min;
      const effectiveReelMin = page.reel_min ?? config.default_reel_min;
      const effectivePostMin = page.post_min ?? config.default_post_min;

      const todayLive = await computeDayForPage({
        page,
        dateKey: todayKey,
        timeZone: config.timezone,
        dailyCutoffHour: config.daily_cutoff_hour,
        hardDeadlineTime: config.manager_review_time,
        graceHours: config.day_grace_hours,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        isLiveToday: !deadlineToday.cutoffPassed,
      });

      const allSpanRecords = resolved.records
        .filter((r) => r.page_id === page.id)
        .sort((a, b) => a.date.localeCompare(b.date));

      const pageRecords = allSpanRecords.filter(
        (r) => r.date >= startDateKey && r.date <= chartEndKey
      );

      const compliance = summarizeCompliance(pageRecords);

      let workPctSum = 0;
      let workPctCount = 0;
      let storiesTargetSum = 0;
      let reelsTargetSum = 0;
      for (const r of pageRecords) {
        if (r.status === "incomplete") continue;
        workPctSum += computeWorkPct(
          r.stories_count,
          r.story_min,
          r.reels_count,
          r.reel_min
        );
        workPctCount++;
        storiesTargetSum += r.story_min;
        reelsTargetSum += r.reel_min;
      }
      const avgDailyWorkPct =
        workPctCount > 0 ? Math.round(workPctSum / workPctCount) : null;

      // Current consecutive complete streak
      let currentStreak = 0;
      for (let i = allSpanRecords.length - 1; i >= 0; i--) {
        const rec = allSpanRecords[i];
        if (rec.status === "incomplete") continue;
        if (rec.status === "complete") currentStreak++;
        else break;
      }

      const pageMediaInWindow = allMedia.filter((m) => {
        if (m.page_id !== page.id || !isTrackableFeedMedia(m)) return false;
        const t = new Date(m.posted_at).getTime();
        return t >= startMs && t < endMs;
      });
      const pageMediaIds = new Set(pageMediaInWindow.map((m) => m.id));
      const pageStoriesInWindow = allStories.filter((s) => {
        if (s.page_id !== page.id) return false;
        const t = new Date(s.posted_at).getTime();
        return t >= startMs && t < endMs;
      });

      const pageAllMedia = allMedia.filter(
        (m) => m.page_id === page.id && isTrackableFeedMedia(m)
      );
      const pageAllMediaIds = new Set(pageAllMedia.map((m) => m.id));
      const pageSnapshots = allSnapshots.filter((s) =>
        pageAllMediaIds.has(s.media_id)
      );

      const viewsMetrics = computeMonthlyReelViews({
        reels: pageAllMedia,
        snapshots: pageSnapshots,
        cycle: syntheticCycle,
      });

      let totalReach = 0;
      let hasReach = false;
      let totalLikes = 0;
      let hasLikes = false;
      let totalComments = 0;
      let hasComments = false;
      let totalShares = 0;
      let hasShares = false;
      let totalSaved = 0;
      let hasSaved = false;

      let topReel: {
        id: string;
        permalink: string | null;
        caption: string | null;
        views: number | null;
        likes: number | null;
        posted_at: string;
        content_kind: "reel" | "carousel" | "post";
      } | null = null;

      for (const m of pageMediaInWindow) {
        const snap = latestSnapMap.get(m.id);
        const kind = classifyContentKind(m);
        if (snap) {
          if (snap.reach !== null) {
            totalReach += snap.reach;
            hasReach = true;
          }
          if (snap.likes !== null) {
            totalLikes += snap.likes;
            hasLikes = true;
          }
          if (snap.comments !== null) {
            totalComments += snap.comments;
            hasComments = true;
          }
          if (snap.shares !== null) {
            totalShares += snap.shares;
            hasShares = true;
          }
          if (snap.saved !== null) {
            totalSaved += snap.saved;
            hasSaved = true;
          }
        }
        const mViews = snap?.views ?? null;
        const mLikes = snap?.likes ?? null;
        const isBetter =
          !topReel ||
          (mViews ?? -1) > (topReel.views ?? -1) ||
          ((mViews ?? -1) === (topReel.views ?? -1) &&
            (mLikes ?? -1) > (topReel.likes ?? -1));
        if (isBetter) {
          topReel = {
            id: m.id,
            permalink: m.permalink,
            caption: m.caption,
            views: mViews,
            likes: mLikes,
            posted_at: m.posted_at,
            content_kind: kind,
          };
        }
      }

      const lockedMonth =
        range === "month"
          ? lockedMonthMap.get(`${page.id}:${year}-${month}`) ?? null
          : null;
      const hasLiveData =
        pageMediaIds.size > 0 ||
        pageStoriesInWindow.length > 0 ||
        compliance.countableDays > 0;
      const useLocked = Boolean(lockedMonth && !hasLiveData);

      const storiesCount = useLocked
        ? lockedMonth!.stories_published
        : Math.max(compliance.totalStories, pageStoriesInWindow.length);
      const reelsCount = useLocked
        ? lockedMonth!.reels_published
        : Math.max(compliance.totalReels, viewsMetrics.reelsPublishedInCycle);
      const carouselsCount = viewsMetrics.carouselsPublishedInCycle;
      const singlePostsCount = viewsMetrics.postsPublishedInCycle;
      const postsCount = carouselsCount + singlePostsCount;

      const totalViews = useLocked
        ? lockedMonth!.month_end_reel_views
        : viewsMetrics.cycleReelViews ?? lockedMonth?.month_end_reel_views ?? null;
      const viewsGained = useLocked
        ? lockedMonth!.month_end_views_gained
        : viewsMetrics.cycleViewsGained ??
          lockedMonth?.month_end_views_gained ??
          null;
      const totalItemsCount = reelsCount + postsCount;
      const avgViewsPerReel =
        viewsMetrics.avgViewsPerReelOnly ??
        (totalViews !== null && totalItemsCount > 0
          ? Math.round(totalViews / totalItemsCount)
          : viewsMetrics.avgViewsPerReel);

      const daysComplete = useLocked
        ? lockedMonth!.days_complete
        : compliance.daysComplete;
      const daysPartial = useLocked
        ? lockedMonth!.days_partial
        : compliance.daysPartial;
      const daysMissed = useLocked
        ? lockedMonth!.days_missed
        : compliance.daysMissed;
      const daysIncomplete = useLocked
        ? lockedMonth!.days_incomplete
        : compliance.daysIncomplete;
      const countableDays = useLocked
        ? lockedMonth!.days_complete +
          lockedMonth!.days_partial +
          lockedMonth!.days_missed
        : compliance.countableDays;
      const compliancePct = useLocked
        ? lockedMonth!.completion_pct
        : compliance.completionPct;

      const effectiveStoriesTarget =
        storiesTargetSum > 0
          ? storiesTargetSum
          : Math.max(1, countableDays) * effectiveStoryMin;
      const effectiveReelsTarget =
        reelsTargetSum > 0
          ? reelsTargetSum
          : Math.max(1, countableDays) * effectiveReelMin;

      const storiesPct =
        effectiveStoriesTarget > 0
          ? Math.round((storiesCount / effectiveStoriesTarget) * 100)
          : 0;
      const reelsPct =
        effectiveReelsTarget > 0
          ? Math.round((reelsCount / effectiveReelsTarget) * 100)
          : 0;

      const avgStoriesPerDay =
        countableDays > 0
          ? Math.round((storiesCount / countableDays) * 10) / 10
          : null;
      const avgReelsPerDay =
        countableDays > 0
          ? Math.round((reelsCount / countableDays) * 10) / 10
          : null;

      let followersStart: number | null = null;
      let followersEnd: number | null = null;
      let followersGained: number | null = null;
      let followerGrowthPct: number | null = null;

      if (useLocked && lockedMonth) {
        followersStart = lockedMonth.followers_start;
        followersEnd = lockedMonth.followers_end;
        followersGained = lockedMonth.followers_gained;
      } else {
        const snaps = followersByPage.get(page.id) ?? [];
        const inRange = snaps.filter((s) => {
          const t = new Date(s.captured_at).getTime();
          return t >= startMs && t < endMs;
        });
        const beforeRange = snaps.filter(
          (s) => new Date(s.captured_at).getTime() < startMs
        );
        if (inRange.length > 0) {
          const latest = inRange[inRange.length - 1];
          const baseline =
            beforeRange.length > 0
              ? beforeRange[beforeRange.length - 1]
              : inRange[0];
          followersStart = baseline.followers_count;
          followersEnd = latest.followers_count;
          if (followersStart !== null && followersEnd !== null) {
            followersGained = followersEnd - followersStart;
          }
        } else if (snaps.length > 0) {
          followersEnd = snaps[snaps.length - 1].followers_count;
        }
      }
      if (
        followersStart !== null &&
        followersGained !== null &&
        followersStart > 0
      ) {
        followerGrowthPct =
          Math.round((followersGained / followersStart) * 1000) / 10;
      }

      const totalEngagements =
        (hasLikes ? totalLikes : 0) +
        (hasComments ? totalComments : 0) +
        (hasShares ? totalShares : 0) +
        (hasSaved ? totalSaved : 0);
      const hasAnyEngagement =
        hasLikes || hasComments || hasShares || hasSaved;
      const engagementDenom =
        hasReach && totalReach > 0
          ? totalReach
          : totalViews && totalViews > 0
            ? totalViews
            : null;
      const engagementRatePct =
        hasAnyEngagement && engagementDenom
          ? Math.round((totalEngagements / engagementDenom) * 1000) / 10
          : null;

      // Daily comparison series across chartDateKeys (full month or 7-day momentum in Daily mode!)
      // Compute live views per upload day from latest media snapshots so trend charts always reflect live views
      const viewsByUploadDate = new Map<string, number>();
      for (const m of pageAllMedia) {
        if (!m.posted_at) continue;
        const snap = latestSnapMap.get(m.id);
        if (snap?.views === null || snap?.views === undefined) continue;
        const dk = toDateKeyInTimezone(m.posted_at, config.timezone);
        viewsByUploadDate.set(dk, (viewsByUploadDate.get(dk) ?? 0) + snap.views);
      }

      const recMap = new Map(allSpanRecords.map((r) => [r.date, r]));
      const dailySeries = chartDateKeys.map((dk) => {
        const rec = recMap.get(dk);
        const wPct =
          rec && rec.status !== "incomplete"
            ? computeWorkPct(
                rec.stories_count,
                rec.story_min,
                rec.reels_count,
                rec.reel_min
              )
            : null;
        const snapViews = viewsByUploadDate.get(dk) ?? 0;
        const recViews = rec?.reel_views_that_day ?? 0;
        return {
          date: dk,
          label: dk.slice(5),
          stories: rec?.stories_count ?? 0,
          reels: rec?.reels_count ?? 0,
          posts: rec?.posts_count ?? 0,
          workPct: wPct ?? 0,
          status: rec?.status ?? null,
          views: Math.max(recViews, snapViews),
        };
      });

      const todayWorkPct = computeWorkPct(
        todayLive.storiesCount,
        todayLive.storyMin,
        todayLive.reelsCount,
        todayLive.reelMin
      );

      const compliancePart = compliancePct ?? 0;
      const workPart = avgDailyWorkPct ?? todayWorkPct;
      const volumePart = Math.min(
        100,
        Math.round((storiesPct + Math.min(100, reelsPct)) / 2)
      );
      const compositeScore = Math.round(
        compliancePart * 0.5 + workPart * 0.35 + volumePart * 0.15
      );

      return {
        pageId: page.id,
        cityName: page.city_name,
        ownerLabel: page.owner_label || "Unassigned",
        username: page.username,
        status: page.status,
        isConnected: page.is_connected,
        lastSyncAt: page.last_sync_at,
        storyMin: effectiveStoryMin,
        reelMin: effectiveReelMin,
        postMin: effectivePostMin,
        compositeScore,
        compliancePct,
        avgDailyWorkPct,
        currentStreak,
        daysComplete,
        daysPartial,
        daysMissed,
        daysIncomplete,
        countableDays,
        storiesCount,
        storiesTarget: effectiveStoriesTarget,
        storiesPct,
        avgStoriesPerDay,
        reelsCount,
        reelsTarget: effectiveReelsTarget,
        reelsPct,
        avgReelsPerDay,
        carouselsCount,
        singlePostsCount,
        postsCount,
        totalPublished: reelsCount + postsCount,
        totalViews,
        reelOnlyViews: viewsMetrics.cycleReelOnlyViews,
        carouselViews: viewsMetrics.cycleCarouselViews,
        singlePostViews: viewsMetrics.cycleSinglePostViews,
        feedPostViews: viewsMetrics.cycleFeedPostViews,
        viewsGained,
        avgViewsPerItem:
          totalViews !== null && reelsCount + postsCount > 0
            ? Math.round(totalViews / (reelsCount + postsCount))
            : null,
        avgViewsPerReel,
        totalReach: hasReach ? totalReach : null,
        totalLikes: hasLikes ? totalLikes : null,
        totalComments: hasComments ? totalComments : null,
        totalShares: hasShares ? totalShares : null,
        totalSaved: hasSaved ? totalSaved : null,
        totalEngagements: hasAnyEngagement ? totalEngagements : null,
        engagementRatePct,
        followersStart,
        followersEnd,
        followersGained,
        followerGrowthPct,
        monthlyViewsTarget: page.monthly_views_target,
        today: {
          stories: todayLive.storiesCount,
          reels: todayLive.reelsCount,
          posts: todayLive.postsCount,
          status: todayLive.status,
          workPct: todayWorkPct,
        },
        topReel,
        dailySeries,
      };
    })
  );

  // Per-page rankings
  const overallRanks = assignDenseRanks(
    rawRows,
    (r) =>
      r.compositeScore * 1_000_000 +
      (r.totalViews ?? 0) * 0.001 +
      r.reelsCount * 10 +
      r.storiesCount
  );
  const complianceRanks = assignDenseRanks(rawRows, (r) => r.compliancePct);
  const workRanks = assignDenseRanks(rawRows, (r) => r.avgDailyWorkPct);
  const storiesRanks = assignDenseRanks(rawRows, (r) => r.storiesCount);
  const reelsRanks = assignDenseRanks(rawRows, (r) => r.reelsCount);
  const viewsRanks = assignDenseRanks(rawRows, (r) => r.totalViews);
  const avgViewsRanks = assignDenseRanks(rawRows, (r) => r.avgViewsPerReel);
  const followersRanks = assignDenseRanks(rawRows, (r) => r.followersGained);
  const engagementRanks = assignDenseRanks(rawRows, (r) => r.totalEngagements);

  const rows = rawRows
    .map((r) => ({
      ...r,
      ranks: {
        overall: overallRanks.get(r) ?? 1,
        compliance: complianceRanks.get(r) ?? null,
        workPct: workRanks.get(r) ?? null,
        stories: storiesRanks.get(r) ?? null,
        reels: reelsRanks.get(r) ?? null,
        views: viewsRanks.get(r) ?? null,
        avgViews: avgViewsRanks.get(r) ?? null,
        followers: followersRanks.get(r) ?? null,
        engagement: engagementRanks.get(r) ?? null,
      },
    }))
    .sort((a, b) => {
      if (a.ranks.overall !== b.ranks.overall) {
        return a.ranks.overall - b.ranks.overall;
      }
      return a.cityName.localeCompare(b.cityName);
    });

  // =========================================================================
  // PERSON / HANDLER AGGREGATED COMPARISON ROWS (compare each person easily!)
  // =========================================================================
  const pagesByHandler = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = r.ownerLabel || "Unassigned";
    const list = pagesByHandler.get(key) ?? [];
    list.push(r);
    pagesByHandler.set(key, list);
  }

  const rawHandlerRows = Array.from(pagesByHandler.entries()).map(
    ([handlerName, group]) => {
      const daysComplete = group.reduce((s, r) => s + r.daysComplete, 0);
      const daysPartial = group.reduce((s, r) => s + r.daysPartial, 0);
      const daysMissed = group.reduce((s, r) => s + r.daysMissed, 0);
      const daysIncomplete = group.reduce((s, r) => s + r.daysIncomplete, 0);
      const countableDays = group.reduce((s, r) => s + r.countableDays, 0);
      const compliancePct =
        countableDays > 0
          ? Math.round((daysComplete / countableDays) * 1000) / 10
          : null;

      const workVals = group
        .map((r) => r.avgDailyWorkPct)
        .filter((v): v is number => v !== null);
      const avgDailyWorkPct =
        workVals.length > 0
          ? Math.round(workVals.reduce((s, v) => s + v, 0) / workVals.length)
          : null;

      const storiesCount = group.reduce((s, r) => s + r.storiesCount, 0);
      const storiesTarget = group.reduce((s, r) => s + r.storiesTarget, 0);
      const storiesPct =
        storiesTarget > 0
          ? Math.round((storiesCount / storiesTarget) * 100)
          : 0;

      const reelsCount = group.reduce((s, r) => s + r.reelsCount, 0);
      const reelsTarget = group.reduce((s, r) => s + r.reelsTarget, 0);
      const reelsPct =
        reelsTarget > 0 ? Math.round((reelsCount / reelsTarget) * 100) : 0;

      const carouselsCount = group.reduce((s, r) => s + r.carouselsCount, 0);
      const singlePostsCount = group.reduce((s, r) => s + r.singlePostsCount, 0);
      const postsCount = carouselsCount + singlePostsCount;

      const hasViews = group.some((r) => r.totalViews !== null);
      const totalViews = hasViews
        ? group.reduce((s, r) => s + (r.totalViews ?? 0), 0)
        : null;
      const hasReelViews = group.some((r) => r.reelOnlyViews !== null);
      const reelOnlyViews = hasReelViews
        ? group.reduce((s, r) => s + (r.reelOnlyViews ?? 0), 0)
        : null;
      const hasCarViews = group.some((r) => r.carouselViews !== null);
      const carouselViews = hasCarViews
        ? group.reduce((s, r) => s + (r.carouselViews ?? 0), 0)
        : null;
      const hasSinglePostViews = group.some((r) => r.singlePostViews !== null);
      const singlePostViews = hasSinglePostViews
        ? group.reduce((s, r) => s + (r.singlePostViews ?? 0), 0)
        : null;
      const hasFeedPostViews = group.some((r) => r.feedPostViews !== null);
      const feedPostViews = hasFeedPostViews
        ? group.reduce((s, r) => s + (r.feedPostViews ?? 0), 0)
        : null;
      const totalPublished = reelsCount + postsCount;
      const avgViewsPerItem =
        totalViews !== null && totalPublished > 0
          ? Math.round(totalViews / totalPublished)
          : null;
      const avgViewsPerReel =
        reelOnlyViews !== null && reelsCount > 0
          ? Math.round(reelOnlyViews / reelsCount)
          : avgViewsPerItem;

      const hasFollowers = group.some((r) => r.followersGained !== null);
      const followersGained = hasFollowers
        ? group.reduce((s, r) => s + (r.followersGained ?? 0), 0)
        : null;
      const hasFollowersEnd = group.some((r) => r.followersEnd !== null);
      const followersEnd = hasFollowersEnd
        ? group.reduce((s, r) => s + (r.followersEnd ?? 0), 0)
        : null;

      const hasLikes = group.some((r) => r.totalLikes !== null);
      const totalLikes = hasLikes
        ? group.reduce((s, r) => s + (r.totalLikes ?? 0), 0)
        : null;
      const hasReach = group.some((r) => r.totalReach !== null);
      const totalReach = hasReach
        ? group.reduce((s, r) => s + (r.totalReach ?? 0), 0)
        : null;
      const hasEng = group.some((r) => r.totalEngagements !== null);
      const totalEngagements = hasEng
        ? group.reduce((s, r) => s + (r.totalEngagements ?? 0), 0)
        : null;
      const engDenom =
        totalReach && totalReach > 0
          ? totalReach
          : totalViews && totalViews > 0
            ? totalViews
            : null;
      const engagementRatePct =
        totalEngagements !== null && engDenom
          ? Math.round((totalEngagements / engDenom) * 1000) / 10
          : null;

      const avgStoriesPerDay =
        countableDays > 0
          ? Math.round((storiesCount / countableDays) * 10) / 10
          : null;
      const avgReelsPerDay =
        countableDays > 0
          ? Math.round((reelsCount / countableDays) * 10) / 10
          : null;

      const currentStreak = Math.max(...group.map((r) => r.currentStreak), 0);

      // Combine daily series across all pages managed by this person
      const dailySeries = chartDateKeys.map((dk, idx) => {
        const stories = group.reduce(
          (s, r) => s + (r.dailySeries[idx]?.stories ?? 0),
          0
        );
        const reels = group.reduce(
          (s, r) => s + (r.dailySeries[idx]?.reels ?? 0),
          0
        );
        const posts = group.reduce(
          (s, r) => s + (r.dailySeries[idx]?.posts ?? 0),
          0
        );
        const views = group.reduce(
          (s, r) => s + (r.dailySeries[idx]?.views ?? 0),
          0
        );
        const workPct = Math.round(
          group.reduce((s, r) => s + (r.dailySeries[idx]?.workPct ?? 0), 0) /
            Math.max(1, group.length)
        );
        return {
          date: dk,
          label: dk.slice(5),
          stories,
          reels,
          posts,
          workPct,
          status: null as null,
          views,
        };
      });

      const todayStories = group.reduce((s, r) => s + r.today.stories, 0);
      const todayReels = group.reduce((s, r) => s + r.today.reels, 0);
      const todayPosts = group.reduce((s, r) => s + r.today.posts, 0);
      const todayWorkPct = Math.round(
        group.reduce((s, r) => s + r.today.workPct, 0) /
          Math.max(1, group.length)
      );
      const storyMin = group.reduce((s, r) => s + r.storyMin, 0);
      const reelMin = group.reduce((s, r) => s + r.reelMin, 0);
      const todayStatus =
        group.every((r) => r.today.status === "complete")
          ? ("complete" as const)
          : group.some(
                (r) =>
                  r.today.status === "complete" || r.today.status === "partial"
              )
            ? ("partial" as const)
            : group.some((r) => r.today.status === "missed")
              ? ("missed" as const)
              : ("incomplete" as const);

      const bestReel =
        group
          .map((r) => r.topReel)
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .sort((a, b) => (b.views ?? -1) - (a.views ?? -1))[0] ?? null;

      const compositeScore = Math.round(
        group.reduce((s, r) => s + r.compositeScore, 0) /
          Math.max(1, group.length)
      );

      const anyActive = group.some((r) => r.status === "active");

      return {
        pageId: `handler:${handlerName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        cityName: handlerName,
        ownerLabel: `${group.length} ${group.length === 1 ? "page" : "pages"}: ${group.map((g) => g.cityName).join(", ")}`,
        username:
          group.length === 1 && group[0].username
            ? group[0].username
            : `${group.length} managed ${group.length === 1 ? "page" : "pages"}`,
        status: anyActive ? ("active" as const) : group[0].status,
        isConnected: group.some((r) => r.isConnected),
        lastSyncAt: group[0].lastSyncAt,
        pagesCount: group.length,
        managedPageIds: group.map((g) => g.pageId),
        storyMin,
        reelMin,
        postMin: 0,
        compositeScore,
        compliancePct,
        avgDailyWorkPct,
        currentStreak,
        daysComplete,
        daysPartial,
        daysMissed,
        daysIncomplete,
        countableDays,
        storiesCount,
        storiesTarget,
        storiesPct,
        avgStoriesPerDay,
        reelsCount,
        reelsTarget,
        reelsPct,
        avgReelsPerDay,
        carouselsCount,
        singlePostsCount,
        postsCount,
        totalPublished,
        totalViews,
        reelOnlyViews,
        carouselViews,
        singlePostViews,
        feedPostViews,
        viewsGained: null as number | null,
        avgViewsPerItem,
        avgViewsPerReel,
        totalReach,
        totalLikes,
        totalComments: null as number | null,
        totalShares: null as number | null,
        totalSaved: null as number | null,
        totalEngagements,
        engagementRatePct,
        followersStart: null as number | null,
        followersEnd,
        followersGained,
        followerGrowthPct: null as number | null,
        monthlyViewsTarget: null as number | null,
        today: {
          stories: todayStories,
          reels: todayReels,
          posts: todayPosts,
          status: todayStatus,
          workPct: todayWorkPct,
        },
        topReel: bestReel,
        dailySeries,
      };
    }
  );

  const handlerOverallRanks = assignDenseRanks(
    rawHandlerRows,
    (r) =>
      r.compositeScore * 1_000_000 +
      (r.totalViews ?? 0) * 0.001 +
      r.reelsCount * 10 +
      r.storiesCount
  );
  const handlerCompRanks = assignDenseRanks(rawHandlerRows, (r) => r.compliancePct);
  const handlerWorkRanks = assignDenseRanks(rawHandlerRows, (r) => r.avgDailyWorkPct);
  const handlerStoriesRanks = assignDenseRanks(rawHandlerRows, (r) => r.storiesCount);
  const handlerReelsRanks = assignDenseRanks(rawHandlerRows, (r) => r.reelsCount);
  const handlerViewsRanks = assignDenseRanks(rawHandlerRows, (r) => r.totalViews);
  const handlerAvgViewsRanks = assignDenseRanks(rawHandlerRows, (r) => r.avgViewsPerReel);
  const handlerFollowersRanks = assignDenseRanks(rawHandlerRows, (r) => r.followersGained);
  const handlerEngRanks = assignDenseRanks(rawHandlerRows, (r) => r.totalEngagements);

  const handlerRows = rawHandlerRows
    .map((r) => ({
      ...r,
      ranks: {
        overall: handlerOverallRanks.get(r) ?? 1,
        compliance: handlerCompRanks.get(r) ?? null,
        workPct: handlerWorkRanks.get(r) ?? null,
        stories: handlerStoriesRanks.get(r) ?? null,
        reels: handlerReelsRanks.get(r) ?? null,
        views: handlerViewsRanks.get(r) ?? null,
        avgViews: handlerAvgViewsRanks.get(r) ?? null,
        followers: handlerFollowersRanks.get(r) ?? null,
        engagement: handlerEngRanks.get(r) ?? null,
      },
    }))
    .sort((a, b) => {
      if (a.ranks.overall !== b.ranks.overall) {
        return a.ranks.overall - b.ranks.overall;
      }
      return a.cityName.localeCompare(b.cityName);
    });

  // Compute Fleet Benchmarks
  const avgOf = (vals: Array<number | null>): number | null => {
    const clean = vals.filter((v): v is number => v !== null);
    if (clean.length === 0) return null;
    return Math.round((clean.reduce((s, v) => s + v, 0) / clean.length) * 10) / 10;
  };
  const avgInt = (vals: Array<number | null>): number | null => {
    const a = avgOf(vals);
    return a === null ? null : Math.round(a);
  };

  const fleetBenchmarks = {
    totalPages: rows.length,
    totalHandlers: handlerRows.length,
    avgCompositeScore: avgInt(rows.map((r) => r.compositeScore)) ?? 0,
    avgCompliancePct: avgOf(rows.map((r) => r.compliancePct)),
    avgDailyWorkPct: avgInt(rows.map((r) => r.avgDailyWorkPct)),
    avgStories: avgInt(rows.map((r) => r.storiesCount)) ?? 0,
    avgReels: avgInt(rows.map((r) => r.reelsCount)) ?? 0,
    avgPosts: avgInt(rows.map((r) => r.postsCount)) ?? 0,
    avgMissedDays: avgOf(rows.map((r) => r.daysMissed)) ?? 0,
    avgViews: avgInt(rows.map((r) => r.totalViews)),
    avgViewsPerReel: avgInt(rows.map((r) => r.avgViewsPerReel)),
    avgFollowersGained: avgInt(rows.map((r) => r.followersGained)),
    avgLikes: avgInt(rows.map((r) => r.totalLikes)),
    avgEngagementRatePct: avgOf(rows.map((r) => r.engagementRatePct)),
    totalStories: rows.reduce((s, r) => s + r.storiesCount, 0),
    totalReels: rows.reduce((s, r) => s + r.reelsCount, 0),
    totalPosts: rows.reduce((s, r) => s + r.postsCount, 0),
    totalViews: rows.some((r) => r.totalViews !== null)
      ? rows.reduce((s, r) => s + (r.totalViews ?? 0), 0)
      : null,
    totalReelViews: rows.some((r) => r.reelOnlyViews !== null)
      ? rows.reduce((s, r) => s + (r.reelOnlyViews ?? 0), 0)
      : null,
    totalCarouselViews: rows.some((r) => r.carouselViews !== null)
      ? rows.reduce((s, r) => s + (r.carouselViews ?? 0), 0)
      : null,
    totalSinglePostViews: rows.some((r) => r.singlePostViews !== null)
      ? rows.reduce((s, r) => s + (r.singlePostViews ?? 0), 0)
      : null,
  };

  // Build TWO dedicated All-Format Viral Leaderboards (zero extra DB/API calls):
  // 1) viralPeriod: Top viral Reels, Carousels & Photo Posts in the selected month/day
  // 2) viralOverall: Top viral Reels, Carousels & Photo Posts across ALL synced history (Day 1 -> Today)
  const pageById = new Map(pages.map((p) => [p.id, p]));
  const latestSnapByMedia = buildLatestSnapshotMap(allSnapshots);
  const seenOverallIds = new Set<string>();
  const allViralPool: Array<{
    id: string;
    pageId: string;
    cityName: string;
    username: string | null;
    ownerLabel: string;
    contentKind: "reel" | "carousel" | "post";
    postedAt: string;
    postedDateKey: string;
    permalink: string | null;
    caption: string | null;
    views: number;
    reach: number | null;
    likes: number;
    comments: number;
    shares: number;
    saved: number;
    totalEngagements: number;
    engagementRatePct: number | null;
  }> = [];

  let allTimeTotalViews = 0;

  for (const m of allMedia) {
    if (!isTrackableFeedMedia(m)) continue;
    if (seenOverallIds.has(m.id)) continue;
    seenOverallIds.add(m.id);

    const page = pageById.get(m.page_id);
    if (!page) continue;

    const snap = latestSnapByMedia.get(m.id);
    const views = snap?.views ?? null;
    if (views === null || views <= 0) continue;

    allTimeTotalViews += views;
    const reach = snap?.reach ?? null;
    const likes = snap?.likes ?? 0;
    const comments = snap?.comments ?? 0;
    const shares = snap?.shares ?? 0;
    const saved = snap?.saved ?? 0;
    const totalEngagements = likes + comments + shares + saved;
    const engBase = reach && reach > 0 ? reach : views;
    const engagementRatePct =
      engBase > 0
        ? Math.round((totalEngagements / engBase) * 1000) / 10
        : null;

    const kind = classifyContentKind(m);
    const postedDateKey = toDateKeyInTimezone(m.posted_at, config.timezone);

    allViralPool.push({
      id: m.id,
      pageId: page.id,
      cityName: page.city_name,
      username: page.username,
      ownerLabel: page.owner_label || "Unassigned",
      contentKind: kind,
      postedAt: m.posted_at,
      postedDateKey,
      permalink: m.permalink,
      caption: m.caption,
      views,
      reach,
      likes,
      comments,
      shares,
      saved,
      totalEngagements,
      engagementRatePct,
    });
  }

  allViralPool.sort((a, b) => b.views - a.views);

  const viralPeriod = allViralPool
    .filter((i) => i.postedDateKey >= startDateKey && i.postedDateKey <= chartEndKey)
    .slice(0, 60);

  const viralOverall = allViralPool.slice(0, 60);

  return NextResponse.json({
    range,
    rangeLabel,
    selectedDateKey: range === "day" || range === "today" ? startDateKey : todayKey,
    startDateKey,
    endDateKey: chartEndKey,
    todayKey,
    timezone: config.timezone,
    year,
    month,
    availableYears,
    chartDateKeys,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    fleetBenchmarks,
    rows,
    handlerRows,
    viralPeriod,
    viralOverall,
    allTimeTotalViews,
  });
}
