import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listAlerts,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import { computeDayForPage } from "@/lib/jobs/close-day";
import { ensureDeadlineSchedulerStarted } from "@/lib/jobs/deadline-scheduler";
import {
  buildCumulativeMonthlyViewsSeries,
  computeMonthlyReelViews,
  computePageCycleMetrics,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getCycleWindowForMonth,
  getDaysRemaining,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  ensureDeadlineSchedulerStarted();

  const url = new URL(request.url);
  const yearParam = Number(url.searchParams.get("year"));
  const monthParam = Number(url.searchParams.get("month"));

  const [
    config,
    pages,
    allStories,
    reels,
    snapshots,
    followerSnapshots,
    dailyRecords,
    activeAlerts,
  ] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
    listFollowerSnapshots(auth.ctx),
    listDailyRecords(auth.ctx),
    listAlerts(auth.ctx, { unresolvedOnly: true }),
  ]);

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );
  const hasExplicitMonth =
    Number.isInteger(yearParam) &&
    yearParam >= 2020 &&
    yearParam <= 2100 &&
    Number.isInteger(monthParam) &&
    monthParam >= 1 &&
    monthParam <= 12;

  const cycle = hasExplicitMonth
    ? getCycleWindowForMonth(
        yearParam,
        monthParam,
        config.month_start_day,
        config.timezone,
        now
      )
    : activeCycle;
  const isCurrentCycle =
    cycle.year === activeCycle.year && cycle.month === activeCycle.month;

  const prevMonth = cycle.month === 1 ? 12 : cycle.month - 1;
  const prevYear = cycle.month === 1 ? cycle.year - 1 : cycle.year;
  const prevCycle = getCycleWindowForMonth(
    prevYear,
    prevMonth,
    config.month_start_day,
    config.timezone,
    now
  );

  const start30KeyForResolve = addDaysToDateKey(todayKey, -30);
  const resolveStartKey =
    start30KeyForResolve < cycle.startDateKey
      ? start30KeyForResolve
      : cycle.startDateKey;
  const resolveEndKey =
    cycle.endDateKey > todayKey ? cycle.endDateKey : todayKey;
  const effectiveDailyRecords = resolveEffectiveDailyRecords({
    pages,
    dailyRecords,
    stories: allStories,
    media: reels,
    snapshots,
    startDateKey: resolveStartKey,
    endDateKey: resolveEndKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  }).records;

  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  // Group follower snapshots by page
  const followersByPage = new Map<string, typeof followerSnapshots>();
  for (const fs of followerSnapshots) {
    const arr = followersByPage.get(fs.page_id) ?? [];
    arr.push(fs);
    followersByPage.set(fs.page_id, arr);
  }
  for (const arr of followersByPage.values()) {
    arr.sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  }

  // Monthly story & reel counts (including today's live items)
  const storiesCycleByPage = new Map<string, number>();
  for (const s of allStories) {
    const t = new Date(s.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      storiesCycleByPage.set(
        s.page_id,
        (storiesCycleByPage.get(s.page_id) ?? 0) + 1
      );
    }
  }
  const reelsCycleByPage = new Map<string, number>();
  const postsCycleByPage = new Map<string, number>();
  for (const r of reels) {
    if (!isTrackableFeedMedia(r)) continue;
    const t = new Date(r.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      if (classifyContentKind(r) === "reel") {
        reelsCycleByPage.set(
          r.page_id,
          (reelsCycleByPage.get(r.page_id) ?? 0) + 1
        );
      } else {
        postsCycleByPage.set(
          r.page_id,
          (postsCycleByPage.get(r.page_id) ?? 0) + 1
        );
      }
    }
  }

  const pageSummaries = await Promise.all(
    pages.map(async (page) => {
      const today = await computeDayForPage({
        page,
        dateKey: todayKey,
        timeZone: config.timezone,
        dailyCutoffHour: config.daily_cutoff_hour,
        hardDeadlineTime: config.manager_review_time,
        graceHours: config.day_grace_hours,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        isLiveToday: true,
      });

      const cycleMetrics = computePageCycleMetrics({
        page,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        dailyRecords: effectiveDailyRecords,
        reels,
        snapshots,
        cycle,
      });

      // Follower gain in active cycle
      const fSnaps = (followersByPage.get(page.id) ?? []).filter(
        (s) => s.followers_count !== null
      );
      const inCycleSnaps = fSnaps.filter((s) => {
        const t = new Date(s.captured_at).getTime();
        return t >= startMs && t < endMs;
      });
      const preCycleSnaps = fSnaps.filter(
        (s) => new Date(s.captured_at).getTime() < startMs
      );

      let followersStart: number | null = null;
      let followersEnd: number | null = null;
      let followersGained: number | null = null;

      if (inCycleSnaps.length > 0) {
        const latest = inCycleSnaps[inCycleSnaps.length - 1];
        const baseline =
          preCycleSnaps.length > 0
            ? preCycleSnaps[preCycleSnaps.length - 1]
            : inCycleSnaps[0];
        followersStart = baseline.followers_count;
        followersEnd = latest.followers_count;
        if (followersStart !== null && followersEnd !== null) {
          followersGained = followersEnd - followersStart;
        }
      }

      const storiesMonth = Math.max(
        cycleMetrics.totalStories,
        storiesCycleByPage.get(page.id) ?? 0
      );
      const reelsMonth = Math.max(
        cycleMetrics.totalReels,
        reelsCycleByPage.get(page.id) ?? 0
      );

      return {
        pageId: page.id,
        cityName: page.city_name,
        ownerLabel: page.owner_label,
        username: page.username,
        status: page.status,
        todayStatus: today.status,
        todayStories: today.storiesCount,
        todayReels: today.reelsCount,
        todayPosts: today.postsCount,
        storyMin: today.storyMin,
        reelMin: today.reelMin,
        completionPct: cycleMetrics.completionPct,
        daysComplete: cycleMetrics.daysComplete,
        daysPartial: cycleMetrics.daysPartial,
        daysMissed: cycleMetrics.daysMissed,
        daysIncomplete: cycleMetrics.daysIncomplete,
        countableDays: cycleMetrics.countableDays,
        storiesMonth,
        reelsMonth,
        postsMonth: postsCycleByPage.get(page.id) ?? cycleMetrics.feedPostsPublishedInCycle,
        cycleReelViews: cycleMetrics.cycleReelViews,
        cycleViewsGained: cycleMetrics.cycleViewsGained,
        followersStart,
        followersEnd,
        followersGained,
        monthlyViewsTarget: cycleMetrics.monthlyViewsTarget,
        targetProgressPct: cycleMetrics.targetProgressPct,
        projectedCycleViews: cycleMetrics.projectedCycleViews,
      };
    })
  );

  // Today's fleet breakdown
  const pagesCompleteToday = pageSummaries.filter(
    (r) => r.todayStatus === "complete"
  ).length;
  const pagesPartialToday = pageSummaries.filter(
    (r) => r.todayStatus === "partial"
  ).length;
  const pagesMissedToday = pageSummaries.filter(
    (r) => r.todayStatus === "missed"
  ).length;
  const pagesIncompleteToday = pageSummaries.filter(
    (r) => r.todayStatus === "incomplete"
  ).length;

  const totalStoriesToday = pageSummaries.reduce(
    (sum, r) => sum + r.todayStories,
    0
  );
  const totalStoriesTargetToday = pageSummaries.reduce(
    (sum, r) => sum + r.storyMin,
    0
  );
  const totalReelsToday = pageSummaries.reduce(
    (sum, r) => sum + r.todayReels,
    0
  );
  const totalReelsTargetToday = pageSummaries.reduce(
    (sum, r) => sum + r.reelMin,
    0
  );

  // Monthly totals
  const overallMonthlyViews = computeMonthlyReelViews({
    reels,
    snapshots,
    cycle,
  });
  const prevMonthlyViews = computeMonthlyReelViews({
    reels,
    snapshots,
    cycle: prevCycle,
  });

  const viewsMomPct =
    overallMonthlyViews.cycleReelViews !== null &&
    prevMonthlyViews.cycleReelViews !== null &&
    prevMonthlyViews.cycleReelViews > 0
      ? Math.round(
          ((overallMonthlyViews.cycleReelViews -
            prevMonthlyViews.cycleReelViews) /
            prevMonthlyViews.cycleReelViews) *
            1000
        ) / 10
      : null;

  const totalStoriesMonth = pageSummaries.reduce(
    (s, p) => s + p.storiesMonth,
    0
  );
  const totalReelsMonth = pageSummaries.reduce((s, p) => s + p.reelsMonth, 0);

  let followersGainedSum = 0;
  let followersStartSum = 0;
  let totalFollowersCurrentSum = 0;
  let hasFollowerGain = false;
  let hasCurrentFollowers = false;
  for (const p of pageSummaries) {
    if (p.followersEnd !== null) {
      totalFollowersCurrentSum += p.followersEnd;
      hasCurrentFollowers = true;
    }
    if (p.followersGained !== null) {
      followersGainedSum += p.followersGained;
      followersStartSum += p.followersStart ?? 0;
      hasFollowerGain = true;
    }
  }
  const followerGrowthPct =
    hasFollowerGain && followersStartSum > 0
      ? Math.round((followersGainedSum / followersStartSum) * 1000) / 10
      : null;

  // Cycle compliance & real task execution breakdown (Stories SLA, Reels SLA, Full Daily SLA)
  const cycleComplete = pageSummaries.reduce((s, p) => s + p.daysComplete, 0);
  const cyclePartial = pageSummaries.reduce((s, p) => s + p.daysPartial, 0);
  const cycleMissed = pageSummaries.reduce((s, p) => s + p.daysMissed, 0);
  const cycleIncomplete = pageSummaries.reduce(
    (s, p) => s + p.daysIncomplete,
    0
  );
  const cycleCountable = cycleComplete + cyclePartial + cycleMissed;
  const cycleComplianceRate =
    cycleCountable > 0
      ? Math.round((cycleComplete / cycleCountable) * 1000) / 10
      : null;

  const countableCycleRecords = effectiveDailyRecords.filter(
    (r) =>
      r.date >= cycle.startDateKey &&
      r.date <= cycle.endDateKey &&
      r.status !== "incomplete"
  );
  const cycleStoriesHitDays = countableCycleRecords.filter(
    (r) => r.stories_count >= r.story_min
  ).length;
  const cycleReelsHitDays = countableCycleRecords.filter(
    (r) => r.reels_count >= r.reel_min
  ).length;
  const cycleStoriesTargetSum = countableCycleRecords.reduce(
    (s, r) => s + r.story_min,
    0
  );
  const cycleStoriesPostedSum = countableCycleRecords.reduce(
    (s, r) => s + r.stories_count,
    0
  );
  const cycleReelsTargetSum = countableCycleRecords.reduce(
    (s, r) => s + r.reel_min,
    0
  );
  const cycleReelsPostedSum = countableCycleRecords.reduce(
    (s, r) => s + r.reels_count,
    0
  );
  const cycleRecCount = countableCycleRecords.length;
  const cycleWorkDoneSum = countableCycleRecords.reduce(
    (s, r) =>
      s +
      Math.min(r.stories_count, r.story_min) +
      Math.min(r.reels_count, r.reel_min),
    0
  );
  const cycleWorkTargetSum = countableCycleRecords.reduce(
    (s, r) => s + r.story_min + r.reel_min,
    0
  );
  const cycleWorkPct =
    cycleWorkTargetSum > 0
      ? Math.round((cycleWorkDoneSum / cycleWorkTargetSum) * 1000) / 10
      : null;
  const pagesAbove80Cycle = pageSummaries.filter(
    (p) => p.completionPct !== null && p.completionPct >= 80
  ).length;

  // Today's live countable execution breakdown
  const todayCountablePages = pageSummaries.filter(
    (p) => p.todayStatus !== "incomplete"
  );
  const todayCountable = todayCountablePages.length;
  const todayComplianceRate =
    todayCountable > 0
      ? Math.round((pagesCompleteToday / todayCountable) * 1000) / 10
      : null;
  const todayWorkDoneSum = todayCountablePages.reduce(
    (s, p) =>
      s +
      Math.min(p.todayStories, p.storyMin) +
      Math.min(p.todayReels, p.reelMin),
    0
  );
  const todayWorkTargetSum = todayCountablePages.reduce(
    (s, p) => s + p.storyMin + p.reelMin,
    0
  );
  const todayWorkPct =
    todayWorkTargetSum > 0
      ? Math.round((todayWorkDoneSum / todayWorkTargetSum) * 1000) / 10
      : 0;
  const pagesActiveToday = pagesCompleteToday + pagesPartialToday;
  const todayStoriesHitPages = todayCountablePages.filter(
    (p) => p.todayStories >= p.storyMin
  ).length;
  const todayReelsHitPages = todayCountablePages.filter(
    (p) => p.todayReels >= p.reelMin
  ).length;
  const todayStoriesPostedCountable = todayCountablePages.reduce(
    (s, p) => s + p.todayStories,
    0
  );
  const todayStoriesTargetCountable = todayCountablePages.reduce(
    (s, p) => s + p.storyMin,
    0
  );
  const todayReelsPostedCountable = todayCountablePages.reduce(
    (s, p) => s + p.todayReels,
    0
  );
  const todayReelsTargetCountable = todayCountablePages.reduce(
    (s, p) => s + p.reelMin,
    0
  );

  // 30-day smooth growth curve (Reel Views, Stories Published, Followers Gained per day)
  const start30Key = addDaysToDateKey(todayKey, -30);
  const yesterdayKey = addDaysToDateKey(todayKey, -1);
  const dateKeys30 = listDateKeysBetween(start30Key, yesterdayKey);

  const recordsByDate = new Map<string, typeof effectiveDailyRecords>();
  for (const r of effectiveDailyRecords) {
    if (r.date >= start30Key && r.date <= yesterdayKey) {
      const list = recordsByDate.get(r.date) ?? [];
      list.push(r);
      recordsByDate.set(r.date, list);
    }
  }

  // Daily fleet follower delta across 30 days
  const fleetFollowersByDate = new Map<string, number>();
  const latestFollowerPerPageDate = new Map<string, number>();
  for (const fs of followerSnapshots) {
    if (fs.followers_count === null) continue;
    const dk = toDateKeyInTimezone(fs.captured_at, config.timezone);
    latestFollowerPerPageDate.set(`${fs.page_id}:${dk}`, fs.followers_count);
  }
  const allSnapDates = listDateKeysBetween(
    addDaysToDateKey(start30Key, -1),
    yesterdayKey
  );
  for (const dk of allSnapDates) {
    let sum = 0;
    let count = 0;
    for (const p of pages) {
      const val = latestFollowerPerPageDate.get(`${p.id}:${dk}`);
      if (val !== undefined) {
        sum += val;
        count++;
      }
    }
    if (count > 0) fleetFollowersByDate.set(dk, sum);
  }

  const trend30d = dateKeys30.map((date) => {
    const recs = recordsByDate.get(date) ?? [];
    let stories = 0;
    let reelsCount = 0;
    for (const r of recs) {
      stories += r.stories_count;
      reelsCount += r.reels_count;
    }
    const prevDate = addDaysToDateKey(date, -1);
    const currF = fleetFollowersByDate.get(date);
    const prevF = fleetFollowersByDate.get(prevDate);
    const followersGained =
      currF !== undefined && prevF !== undefined ? Math.max(0, currF - prevF) : 0;

    return {
      date,
      label: date.slice(5),
      stories,
      reels: reelsCount,
      followersGained,
    };
  });

  // Mathematically sound cumulative monthly reel views curve across active month [cycleStart..today]
  const cycleEndForSeries =
    todayKey < cycle.endDateKey ? todayKey : cycle.endDateKey;
  const cycleDateKeys = listDateKeysBetween(
    cycle.startDateKey,
    cycleEndForSeries
  );
  const monthlyViewsSeries = buildCumulativeMonthlyViewsSeries({
    reels,
    snapshots,
    cycle,
    dateKeys: cycleDateKeys,
    timeZone: config.timezone,
  });

  // All pages ranked by Monthly Views & by Followers Gained
  const topByViews = [...pageSummaries]
    .sort((a, b) => (b.cycleReelViews ?? -1) - (a.cycleReelViews ?? -1))
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      username: p.username,
      value: p.cycleReelViews ?? 0,
      secondary: p.cycleViewsGained,
      reelsMonth: p.reelsMonth,
    }));

  const topByFollowers = [...pageSummaries]
    .sort((a, b) => (b.followersGained ?? -1) - (a.followersGained ?? -1))
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      username: p.username,
      value: p.followersGained ?? 0,
      totalFollowers: p.followersEnd,
    }));

  // Pages with optional Monthly Views Target set
  const goalPacing = pageSummaries
    .filter((p) => p.monthlyViewsTarget && p.monthlyViewsTarget > 0)
    .sort((a, b) => (b.targetProgressPct ?? 0) - (a.targetProgressPct ?? 0))
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      currentViews: p.cycleReelViews ?? 0,
      target: p.monthlyViewsTarget!,
      pct: p.targetProgressPct ?? 0,
      projected: p.projectedCycleViews,
    }));

  // Top 4 & Needs Action 4 (Cycle & Today real execution arrays)
  const byCompletion = [...pageSummaries].sort(
    (a, b) => (b.completionPct ?? -1) - (a.completionPct ?? -1)
  );
  const topPerformers = byCompletion.slice(0, 4).map((p) => ({
    pageId: p.pageId,
    cityName: p.cityName,
    username: p.username,
    completionPct: p.completionPct,
    daysComplete: p.daysComplete,
    countableDays: p.countableDays,
    daysMissed: p.daysMissed,
    storiesMonth: p.storiesMonth,
    reelsMonth: p.reelsMonth,
    views: p.cycleReelViews,
  }));
  const needsCoaching = [...byCompletion]
    .reverse()
    .slice(0, 4)
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      username: p.username,
      completionPct: p.completionPct,
      daysComplete: p.daysComplete,
      countableDays: p.countableDays,
      missedDays: p.daysMissed,
      storiesMonth: p.storiesMonth,
      reelsMonth: p.reelsMonth,
    }));

  const computeTodayWorkPct = (p: (typeof pageSummaries)[number]) => {
    if (p.todayStatus === "incomplete") return -1;
    const total = p.storyMin + p.reelMin;
    const done =
      Math.min(p.todayStories, p.storyMin) + Math.min(p.todayReels, p.reelMin);
    return total > 0 ? Math.round((done / total) * 100) : 100;
  };

  const todayRanked = [...pageSummaries].sort(
    (a, b) => computeTodayWorkPct(b) - computeTodayWorkPct(a)
  );
  const todayTopPages = todayRanked
    .filter((p) => p.todayStatus !== "incomplete")
    .slice(0, 4)
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      username: p.username,
      status: p.todayStatus,
      stories: p.todayStories,
      storyMin: p.storyMin,
      reels: p.todayReels,
      reelMin: p.reelMin,
      workPct: Math.max(0, computeTodayWorkPct(p)),
    }));
  const todayNeedsActionPages = [...pageSummaries]
    .filter((p) => p.todayStatus === "missed" || p.todayStatus === "partial")
    .sort((a, b) => computeTodayWorkPct(a) - computeTodayWorkPct(b))
    .slice(0, 4)
    .map((p) => ({
      pageId: p.pageId,
      cityName: p.cityName,
      username: p.username,
      status: p.todayStatus,
      stories: p.todayStories,
      storyMin: p.storyMin,
      reels: p.todayReels,
      reelMin: p.reelMin,
      storiesShort: Math.max(0, p.storyMin - p.todayStories),
      reelsShort: Math.max(0, p.reelMin - p.todayReels),
      workPct: Math.max(0, computeTodayWorkPct(p)),
    }));

  // Compact token readiness
  let healthyTokens = 0;
  let expiringTokens = 0;
  let actionRequiredTokens = 0;
  for (const p of pages) {
    if (!p.is_connected) {
      actionRequiredTokens++;
      continue;
    }
    const d = getDaysRemaining(p.token_expires_at, now);
    if (d !== null && d <= 0) actionRequiredTokens++;
    else if (d !== null && d <= 7) expiringTokens++;
    else healthyTokens++;
  }

  const totalPostsMonth = pageSummaries.reduce((sum, r) => sum + r.postsMonth, 0);
  const totalContentMonth = totalReelsMonth + totalPostsMonth;

  return NextResponse.json({
    todayKey,
    timezone: config.timezone,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    isAdmin: auth.user.role === "admin",
    cycle: {
      label: cycle.label,
      year: cycle.year,
      month: cycle.month,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
      elapsedDays: cycle.elapsedDays,
      totalDays: cycle.totalDays,
      isCurrentCycle,
    },
    previousCycleLabel: prevCycle.label,
    previousCycleYear: prevYear,
    previousCycleMonth: prevMonth,
    summary: {
      totalPages: pages.length,
      pagesCompleteToday,
      pagesPartialToday,
      pagesMissedToday,
      pagesIncompleteToday,
      pagesActiveToday,
      todayWorkPct,
      totalStoriesToday,
      totalStoriesTargetToday,
      totalReelsToday,
      totalReelsTargetToday,
      totalPostsToday: pageSummaries.reduce((sum, r) => sum + r.todayPosts, 0),
      totalStoriesMonth,
      totalReelsMonth,
      totalPostsMonth,
      monthlyReelViews: overallMonthlyViews.cycleReelViews,
      monthlyReelOnlyViews: overallMonthlyViews.cycleReelOnlyViews,
      monthlyCarouselViews: overallMonthlyViews.cycleCarouselViews,
      monthlySinglePostViews: overallMonthlyViews.cycleSinglePostViews,
      monthlyFeedPostViews: overallMonthlyViews.cycleFeedPostViews,
      monthlyViewsGained: overallMonthlyViews.cycleViewsGained,
      avgViewsPerReel:
        overallMonthlyViews.avgViewsPerReelOnly ??
        (overallMonthlyViews.cycleReelOnlyViews !== null && totalReelsMonth > 0
          ? Math.round(overallMonthlyViews.cycleReelOnlyViews / totalReelsMonth)
          : null),
      avgViewsPerItem:
        overallMonthlyViews.cycleReelViews !== null && totalContentMonth > 0
          ? Math.round(overallMonthlyViews.cycleReelViews / totalContentMonth)
          : null,
      viewsMomPct,
      totalFollowersCurrent: hasCurrentFollowers ? totalFollowersCurrentSum : null,
      followersGainedMonth: hasFollowerGain ? followersGainedSum : null,
      followerGrowthPct,
      cycleComplianceRate,
      cycleWorkPct,
      activeAlertsCount: activeAlerts.length,
    },
    cycleCompliance: {
      complete: cycleComplete,
      partial: cyclePartial,
      missed: cycleMissed,
      incomplete: cycleIncomplete,
      countable: cycleCountable,
      ratePct: cycleComplianceRate,
    },
    execution: {
      cycle: {
        complete: cycleComplete,
        partial: cyclePartial,
        missed: cycleMissed,
        incomplete: cycleIncomplete,
        countable: cycleCountable,
        ratePct: cycleComplianceRate,
        storiesHitCount: cycleStoriesHitDays,
        storiesHitRatePct:
          cycleRecCount > 0
            ? Math.round((cycleStoriesHitDays / cycleRecCount) * 1000) / 10
            : null,
        storiesPosted: cycleStoriesPostedSum,
        storiesTarget: cycleStoriesTargetSum,
        reelsHitCount: cycleReelsHitDays,
        reelsHitRatePct:
          cycleRecCount > 0
            ? Math.round((cycleReelsHitDays / cycleRecCount) * 1000) / 10
            : null,
        reelsPosted: cycleReelsPostedSum,
        reelsTarget: cycleReelsTargetSum,
        pagesAbove80: pagesAbove80Cycle,
        totalPages: pages.length,
      },
      today: {
        complete: pagesCompleteToday,
        partial: pagesPartialToday,
        missed: pagesMissedToday,
        incomplete: pagesIncompleteToday,
        countable: todayCountable,
        ratePct: todayComplianceRate,
        storiesHitCount: todayStoriesHitPages,
        storiesHitRatePct:
          todayCountable > 0
            ? Math.round((todayStoriesHitPages / todayCountable) * 1000) / 10
            : null,
        storiesPosted: todayStoriesPostedCountable,
        storiesTarget: todayStoriesTargetCountable,
        reelsHitCount: todayReelsHitPages,
        reelsHitRatePct:
          todayCountable > 0
            ? Math.round((todayReelsHitPages / todayCountable) * 1000) / 10
            : null,
        reelsPosted: todayReelsPostedCountable,
        reelsTarget: todayReelsTargetCountable,
        topPages: todayTopPages,
        needsActionPages: todayNeedsActionPages,
      },
    },
    trend30d,
    monthlyViewsSeries,
    topByViews,
    topByFollowers,
    goalPacing,
    topPerformers,
    needsCoaching,
    tokenHealth: {
      healthy: healthyTokens,
      expiring: expiringTokens,
      actionRequired: actionRequiredTokens,
    },
  });
}
