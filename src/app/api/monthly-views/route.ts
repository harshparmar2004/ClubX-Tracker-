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
import { computePageCycleMetrics } from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export type PageClassification =
  | "top"
  | "strong"
  | "growing"
  | "watchlist";

function classifyPage(params: {
  views: number | null;
  completionPct: number | null;
  workRatePct: number | null;
  totalPublished: number;
  medianViews: number;
}): PageClassification {
  const { views, completionPct, workRatePct, totalPublished, medianViews } =
    params;
  const v = views ?? 0;
  const c = Math.max(completionPct ?? 0, workRatePct ?? 0);

  if (
    v >= Math.max(100_000, medianViews * 1.5) ||
    (v >= Math.max(50_000, medianViews * 1.25) && c >= 60)
  ) {
    return "top";
  }
  if (v >= medianViews || c >= 65) {
    return "strong";
  }
  if (v > 0 && (totalPublished >= 10 || c >= 25)) {
    return "growing";
  }
  return "watchlist";
}

function pctDelta(curr: number | null, prev: number | null): number | null {
  if (curr === null || prev === null || prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [
    config,
    pages,
    dailyRecords,
    allStories,
    allReels,
    mediaSnapshots,
    followerSnapshots,
    allMonthlySnapshots,
  ] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listDailyRecords(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
    listFollowerSnapshots(auth.ctx),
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
  const year = Number(url.searchParams.get("year") || activeCycle.year);
  const month = Number(url.searchParams.get("month") || activeCycle.month);

  const cycle = getCycleWindowForMonth(
    year,
    month,
    config.month_start_day,
    config.timezone,
    now
  );
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevCycle = getCycleWindowForMonth(
    prevYear,
    prevMonth,
    config.month_start_day,
    config.timezone,
    now
  );

  // Index locked monthly snapshots by `${page_id}:${year}-${month}`
  const lockedMap = new Map(
    allMonthlySnapshots.map((ms) => [
      `${ms.page_id}:${ms.year}-${ms.month}`,
      ms,
    ])
  );
  const availableYearsSet = new Set<number>([activeCycle.year]);
  for (const ms of allMonthlySnapshots) availableYearsSet.add(ms.year);
  const availableYears = Array.from(availableYearsSet).sort((a, b) => b - a);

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

  // Stories & reels directly in this month's exact [startUtc, endUtc) window
  const storiesCountByPage = new Map<string, number>();
  for (const s of allStories) {
    const t = new Date(s.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      storiesCountByPage.set(
        s.page_id,
        (storiesCountByPage.get(s.page_id) ?? 0) + 1
      );
    }
  }

  const reelsCountByPage = new Map<string, number>();
  const carouselsCountByPage = new Map<string, number>();
  const singlePostsCountByPage = new Map<string, number>();
  for (const r of allReels) {
    if (!isTrackableFeedMedia(r)) continue;
    const t = new Date(r.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      const kind = classifyContentKind(r);
      if (kind === "reel") {
        reelsCountByPage.set(
          r.page_id,
          (reelsCountByPage.get(r.page_id) ?? 0) + 1
        );
      } else if (kind === "carousel") {
        carouselsCountByPage.set(
          r.page_id,
          (carouselsCountByPage.get(r.page_id) ?? 0) + 1
        );
      } else {
        singlePostsCountByPage.set(
          r.page_id,
          (singlePostsCountByPage.get(r.page_id) ?? 0) + 1
        );
      }
    }
  }

  const effectiveDailyRecords = resolveEffectiveDailyRecords({
    pages,
    dailyRecords,
    stories: allStories,
    media: allReels,
    snapshots: mediaSnapshots,
    startDateKey: prevCycle.startDateKey,
    endDateKey: cycle.endDateKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  }).records;

  let lockedPagesCount = 0;

  const rawRows = pages.map((page) => {
    const locked = lockedMap.get(`${page.id}:${year}-${month}`) ?? null;
    const prevLocked =
      lockedMap.get(`${page.id}:${prevYear}-${prevMonth}`) ?? null;
    const priorYearLocked =
      lockedMap.get(`${page.id}:${year - 1}-${month}`) ?? null;

    if (locked) lockedPagesCount++;

    const cm = computePageCycleMetrics({
      page,
      defaultStoryMin: config.default_story_min,
      defaultReelMin: config.default_reel_min,
      dailyRecords: effectiveDailyRecords,
      reels: allReels,
      snapshots: mediaSnapshots,
      cycle,
    });
    const prevCm = computePageCycleMetrics({
      page,
      defaultStoryMin: config.default_story_min,
      defaultReelMin: config.default_reel_min,
      dailyRecords: effectiveDailyRecords,
      reels: allReels,
      snapshots: mediaSnapshots,
      cycle: prevCycle,
    });

    const rawStories = Math.max(
      cm.totalStories,
      storiesCountByPage.get(page.id) ?? 0
    );
    const rawReels = Math.max(
      cm.totalReels,
      reelsCountByPage.get(page.id) ?? 0
    );
    const carouselsUploaded =
      carouselsCountByPage.get(page.id) ?? cm.carouselsPublishedInCycle;
    const singlePostsUploaded =
      singlePostsCountByPage.get(page.id) ?? cm.postsPublishedInCycle;
    const feedPostsUploaded = carouselsUploaded + singlePostsUploaded;
    const hasLiveMediaInMonth =
      rawReels > 0 ||
      feedPostsUploaded > 0 ||
      rawStories > 0 ||
      cm.countableDays > 0;

    // If this is an archived month (e.g. Jan 2025 - Oct 2026) with a locked snapshot
    // and no granular live rows in memory, serve the permanent locked monthly snapshot seamlessly.
    const useLockedAsPrimary = Boolean(locked && !hasLiveMediaInMonth);

    const storiesShared = useLockedAsPrimary
      ? locked!.stories_published
      : rawStories;
    const reelsUploaded = useLockedAsPrimary
      ? locked!.reels_published
      : rawReels;

    const totalViews = useLockedAsPrimary
      ? locked!.month_end_reel_views
      : cm.cycleReelViews ?? locked?.month_end_reel_views ?? null;
    const viewsGained = useLockedAsPrimary
      ? locked!.month_end_views_gained
      : cm.cycleViewsGained ?? locked?.month_end_views_gained ?? null;

    const lockedMonthEndViews = locked?.month_end_reel_views ?? null;
    const lateViewsSinceClose =
      !useLockedAsPrimary &&
      lockedMonthEndViews !== null &&
      totalViews !== null &&
      totalViews > lockedMonthEndViews
        ? totalViews - lockedMonthEndViews
        : null;

    // Follower gain during cycle
    let followersStart: number | null = null;
    let followersEnd: number | null = null;
    let followersGained: number | null = null;
    let followerGrowthPct: number | null = null;

    if (useLockedAsPrimary && locked) {
      followersStart = locked.followers_start;
      followersEnd = locked.followers_end;
      followersGained = locked.followers_gained;
      if (followersStart !== null && followersGained !== null && followersStart > 0) {
        followerGrowthPct =
          Math.round((followersGained / followersStart) * 1000) / 10;
      }
    } else {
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
          followerGrowthPct =
            followersStart > 0
              ? Math.round((followersGained / followersStart) * 1000) / 10
              : null;
        }
      } else if (locked) {
        followersStart = locked.followers_start;
        followersEnd = locked.followers_end;
        followersGained = locked.followers_gained;
        if (followersStart !== null && followersGained !== null && followersStart > 0) {
          followerGrowthPct =
            Math.round((followersGained / followersStart) * 1000) / 10;
        }
      }
    }

    const daysComplete = useLockedAsPrimary ? locked!.days_complete : cm.daysComplete;
    const daysPartial = useLockedAsPrimary ? locked!.days_partial : cm.daysPartial;
    const daysMissed = useLockedAsPrimary ? locked!.days_missed : cm.daysMissed;
    const daysIncomplete = useLockedAsPrimary ? locked!.days_incomplete : cm.daysIncomplete;
    const countableDays = useLockedAsPrimary
      ? locked!.days_complete + locked!.days_partial + locked!.days_missed
      : cm.countableDays;
    const completionPct = useLockedAsPrimary
      ? locked!.completion_pct
      : cm.completionPct;

    // Real work-weighted execution % across countable days in this cycle
    const pageCycleRecs = effectiveDailyRecords.filter(
      (r) =>
        r.page_id === page.id &&
        r.date >= cycle.startDateKey &&
        r.date <= cycle.endDateKey &&
        r.status !== "incomplete"
    );
    const pageWorkDone = pageCycleRecs.reduce(
      (s, r) =>
        s +
        Math.min(r.stories_count, r.story_min) +
        Math.min(r.reels_count, r.reel_min),
      0
    );
    const pageWorkTarget = pageCycleRecs.reduce(
      (s, r) => s + r.story_min + r.reel_min,
      0
    );
    const workRatePct =
      pageWorkTarget > 0
        ? Math.round((pageWorkDone / pageWorkTarget) * 1000) / 10
        : completionPct;
    const reelsSlaHitDays = pageCycleRecs.filter(
      (r) => r.reels_count >= r.reel_min
    ).length;
    const reelsSlaPct =
      pageCycleRecs.length > 0
        ? Math.round((reelsSlaHitDays / pageCycleRecs.length) * 1000) / 10
        : null;

    const totalPublished = reelsUploaded + feedPostsUploaded;
    // Exact all-format average views per published item (Reels + Carousels + Posts)
    const avgViewsPerItem =
      totalViews !== null && totalPublished > 0
        ? Math.round(totalViews / totalPublished)
        : null;
    // Exact Reel-only average (never inflated by Carousel or Photo Post views!)
    const avgViewsPerReel =
      cm.avgViewsPerReelOnly ??
      (cm.cycleReelOnlyViews !== null && reelsUploaded > 0
        ? Math.round(cm.cycleReelOnlyViews / reelsUploaded)
        : useLockedAsPrimary && totalViews !== null && reelsUploaded > 0
          ? Math.round(totalViews / reelsUploaded)
          : null);

    const prevMonthViews =
      prevCm.cycleReelViews ?? prevLocked?.month_end_reel_views ?? null;
    const viewsDeltaPct = pctDelta(totalViews, prevMonthViews);

    const priorYearViews = priorYearLocked?.month_end_reel_views ?? null;
    const yoyViewsDeltaPct = pctDelta(
      lockedMonthEndViews ?? totalViews,
      priorYearViews
    );

    const elapsedDaysForAvg = useLockedAsPrimary
      ? cycle.totalDays
      : cycle.elapsedDays;

    return {
      pageId: page.id,
      cityName: page.city_name,
      ownerLabel: page.owner_label,
      username: page.username,
      accountType: page.account_type,
      status: page.status,
      reelsUploaded,
      carouselsUploaded,
      singlePostsUploaded,
      feedPostsUploaded,
      totalPublished,
      totalViews,
      reelOnlyViews: cm.cycleReelOnlyViews,
      carouselViews: cm.cycleCarouselViews,
      singlePostViews: cm.cycleSinglePostViews,
      feedPostViews: cm.cycleFeedPostViews,
      lockedMonthEndViews,
      lateViewsSinceClose,
      viewsGained,
      avgViewsPerItem,
      avgViewsPerReel,
      avgViewsPerCarousel: cm.avgViewsPerCarousel,
      avgViewsPerSinglePost: cm.avgViewsPerSinglePost,
      followersStart,
      followersEnd,
      followersGained,
      followerGrowthPct,
      storiesShared,
      avgStoriesPerDay:
        elapsedDaysForAvg > 0
          ? Math.round((storiesShared / elapsedDaysForAvg) * 10) / 10
          : null,
      daysComplete,
      daysPartial,
      countableDays,
      daysMissed,
      daysIncomplete,
      completionPct,
      workRatePct,
      reelsSlaPct,
      workDone: pageWorkDone,
      workTarget: pageWorkTarget,
      monthlyViewsTarget: cm.monthlyViewsTarget,
      targetProgressPct:
        page.monthly_views_target && totalViews !== null
          ? Math.round((totalViews / page.monthly_views_target) * 1000) / 10
          : cm.targetProgressPct,
      prevMonthViews,
      viewsDeltaPct,
      priorYearViews,
      yoyViewsDeltaPct,
      isLocked: Boolean(locked),
    };
  });

  // Compute median views across pages to classify pages objectively
  const nonZeroViews = rawRows
    .map((r) => r.totalViews)
    .filter((v): v is number => v !== null && v > 0)
    .sort((a, b) => a - b);
  const medianViews =
    nonZeroViews.length > 0
      ? nonZeroViews[Math.floor(nonZeroViews.length / 2)]
      : 50_000;

  const rows = rawRows
    .map((r) => ({
      ...r,
      classification: classifyPage({
        views: r.totalViews,
        completionPct: r.completionPct,
        workRatePct: r.workRatePct,
        totalPublished: r.totalPublished,
        medianViews,
      }),
    }))
    .sort((a, b) => (b.totalViews ?? -1) - (a.totalViews ?? -1));

  // Fleet monthly summary (all formats cleanly separated)
  let totalViewsSum = 0;
  let hasViews = false;
  let reelOnlyViewsSum = 0;
  let hasReelOnlyViews = false;
  let carouselViewsSum = 0;
  let hasCarouselViews = false;
  let singlePostViewsSum = 0;
  let hasSinglePostViews = false;
  let feedPostViewsSum = 0;
  let hasFeedPostViews = false;
  let lockedViewsSum = 0;
  let hasLockedViews = false;
  let viewsGainedSum = 0;
  let hasGained = false;
  let followersGainedSum = 0;
  let hasFollowerGain = false;
  let followersStartSum = 0;
  let totalFollowersCurrentSum = 0;
  let hasCurrentFollowers = false;
  let reelsUploadedSum = 0;
  let carouselsUploadedSum = 0;
  let singlePostsUploadedSum = 0;
  let feedPostsUploadedSum = 0;
  let storiesSharedSum = 0;
  let totalCompleteDays = 0;
  let totalCountableDays = 0;
  let totalWorkDone = 0;
  let totalWorkTarget = 0;

  for (const r of rows) {
    reelsUploadedSum += r.reelsUploaded;
    carouselsUploadedSum += r.carouselsUploaded;
    singlePostsUploadedSum += r.singlePostsUploaded;
    feedPostsUploadedSum += r.feedPostsUploaded;
    storiesSharedSum += r.storiesShared;
    totalCompleteDays += r.daysComplete;
    totalCountableDays += r.countableDays;
    totalWorkDone += r.workDone;
    totalWorkTarget += r.workTarget;
    if (r.totalViews !== null) {
      totalViewsSum += r.totalViews;
      hasViews = true;
    }
    if (r.reelOnlyViews !== null) {
      reelOnlyViewsSum += r.reelOnlyViews;
      hasReelOnlyViews = true;
    }
    if (r.carouselViews !== null) {
      carouselViewsSum += r.carouselViews;
      hasCarouselViews = true;
    }
    if (r.singlePostViews !== null) {
      singlePostViewsSum += r.singlePostViews;
      hasSinglePostViews = true;
    }
    if (r.feedPostViews !== null) {
      feedPostViewsSum += r.feedPostViews;
      hasFeedPostViews = true;
    }
    if (r.lockedMonthEndViews !== null) {
      lockedViewsSum += r.lockedMonthEndViews;
      hasLockedViews = true;
    }
    if (r.viewsGained !== null) {
      viewsGainedSum += r.viewsGained;
      hasGained = true;
    }
    if (r.followersEnd !== null) {
      totalFollowersCurrentSum += r.followersEnd;
      hasCurrentFollowers = true;
    }
    if (r.followersGained !== null) {
      followersGainedSum += r.followersGained;
      hasFollowerGain = true;
      followersStartSum += r.followersStart ?? 0;
    }
  }

  const totalPublishedSum = reelsUploadedSum + feedPostsUploadedSum;

  return NextResponse.json({
    cycle: {
      label: cycle.label,
      year: cycle.year,
      month: cycle.month,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
      elapsedDays: cycle.elapsedDays,
      totalDays: cycle.totalDays,
    },
    isLockedMonth: lockedPagesCount > 0,
    availableYears,
    previousCycleLabel: prevCycle.label,
    todayKey,
    timezone: config.timezone,
    summary: {
      totalPages: rows.length,
      reelsUploaded: reelsUploadedSum,
      carouselsUploaded: carouselsUploadedSum,
      singlePostsUploaded: singlePostsUploadedSum,
      feedPostsUploaded: feedPostsUploadedSum,
      totalPublished: totalPublishedSum,
      totalViews: hasViews ? totalViewsSum : null,
      reelOnlyViews: hasReelOnlyViews ? reelOnlyViewsSum : null,
      carouselViews: hasCarouselViews ? carouselViewsSum : null,
      singlePostViews: hasSinglePostViews ? singlePostViewsSum : null,
      feedPostViews: hasFeedPostViews ? feedPostViewsSum : null,
      lockedMonthEndViews: hasLockedViews ? lockedViewsSum : null,
      viewsGained: hasGained ? viewsGainedSum : null,
      avgViewsPerItem:
        hasViews && totalPublishedSum > 0
          ? Math.round(totalViewsSum / totalPublishedSum)
          : null,
      avgViewsPerReel:
        hasReelOnlyViews && reelsUploadedSum > 0
          ? Math.round(reelOnlyViewsSum / reelsUploadedSum)
          : null,
      avgViewsPerCarousel:
        hasCarouselViews && carouselsUploadedSum > 0
          ? Math.round(carouselViewsSum / carouselsUploadedSum)
          : null,
      avgViewsPerSinglePost:
        hasSinglePostViews && singlePostsUploadedSum > 0
          ? Math.round(singlePostViewsSum / singlePostsUploadedSum)
          : null,
      totalFollowersCurrent: hasCurrentFollowers
        ? totalFollowersCurrentSum
        : null,
      followersGained: hasFollowerGain ? followersGainedSum : null,
      followerGrowthPct:
        hasFollowerGain && followersStartSum > 0
          ? Math.round((followersGainedSum / followersStartSum) * 1000) / 10
          : null,
      storiesShared: storiesSharedSum,
      fleetCompletionPct:
        totalCountableDays > 0
          ? Math.round((totalCompleteDays / totalCountableDays) * 1000) / 10
          : null,
      fleetWorkRatePct:
        totalWorkTarget > 0
          ? Math.round((totalWorkDone / totalWorkTarget) * 1000) / 10
          : null,
      tierCounts: {
        top: rows.filter((r) => r.classification === "top").length,
        strong: rows.filter((r) => r.classification === "strong").length,
        growing: rows.filter((r) => r.classification === "growing").length,
        watchlist: rows.filter((r) => r.classification === "watchlist").length,
      },
    },
    rows,
  });
}
