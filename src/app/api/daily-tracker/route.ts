import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listDailyRecords,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import { computeDayForPage } from "@/lib/jobs/close-day";
import { ensureDeadlineSchedulerStarted } from "@/lib/jobs/deadline-scheduler";
import {
  buildDayReelsLookup,
  buildLatestSnapshotMap,
  computeMonthlyReelViews,
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getDailyDeadlineState,
  getDayComplianceWindowUtc,
  getDayWindowUtc,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;
  ensureDeadlineSchedulerStarted();

  const config = await getAppConfigPublic(auth.ctx);
  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);

  const url = new URL(request.url);
  const requestedDate = url.searchParams.get("date");
  const dateKey =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : todayKey;

  const isToday = dateKey === todayKey;

  // Optional day items detail if `?detailPageId=...` requested for drawer preview
  const detailPageId = url.searchParams.get("detailPageId");
  if (detailPageId) {
    const { start, end } = getDayWindowUtc(dateKey, config.timezone);
    const { cutoff: hardDeadlineUtc } = getDayComplianceWindowUtc(
      dateKey,
      config.timezone,
      config.daily_cutoff_hour,
      config.manager_review_time
    );
    const [stories, allDayMedia] = await Promise.all([
      listStories(auth.ctx, {
        pageId: detailPageId,
        sinceIso: start.toISOString(),
        untilIso: end.toISOString(),
      }),
      listMedia(auth.ctx, {
        pageId: detailPageId,
        sinceIso: start.toISOString(),
        untilIso: end.toISOString(),
      }),
    ]);
    const trackable = allDayMedia.filter(isTrackableFeedMedia);
    const snaps =
      trackable.length > 0
        ? await listMediaSnapshots(auth.ctx, {
            mediaIds: trackable.map((r) => r.id),
          })
        : [];
    const latest = buildLatestSnapshotMap(snaps);

    const enrichItem = (r: (typeof trackable)[number]) => ({
      ...r,
      content_kind: classifyContentKind(r),
      after_deadline: new Date(r.posted_at).getTime() >= hardDeadlineUtc.getTime(),
      views: latest.get(r.id)?.views ?? null,
      reach: latest.get(r.id)?.reach ?? null,
      likes: latest.get(r.id)?.likes ?? null,
      comments: latest.get(r.id)?.comments ?? null,
      shares: latest.get(r.id)?.shares ?? null,
      saved: latest.get(r.id)?.saved ?? null,
    });
    const enrichedMedia = trackable.map(enrichItem);
    const reels = enrichedMedia.filter((m) => m.content_kind === "reel");
    const posts = enrichedMedia.filter((m) => m.content_kind !== "reel");

    return NextResponse.json({
      dateKey,
      pageId: detailPageId,
      deadlineIso: hardDeadlineUtc.toISOString(),
      stories: [...stories]
        .sort(
          (a, b) =>
            new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()
        )
        .map((s) => ({
          ...s,
          after_deadline:
            new Date(s.posted_at).getTime() >= hardDeadlineUtc.getTime(),
        })),
      reels,
      posts,
    });
  }

  const cycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  // Pull enough daily_records for both active cycle metrics AND 7-day compliance strip
  const trailStartKey = addDaysToDateKey(dateKey, -6);
  const fetchStartKey =
    trailStartKey < cycle.startDateKey ? trailStartKey : cycle.startDateKey;
  const fetchEndKey =
    dateKey > cycle.endDateKey ? dateKey : cycle.endDateKey;

  const [pages, allDailyRecords, allStories, allReels, allSnapshots] =
    await Promise.all([
      listPagesSafe(auth.ctx),
      listDailyRecords(auth.ctx, {
        startDate: fetchStartKey,
        endDate: fetchEndKey,
      }),
      listStories(auth.ctx),
      listMedia(auth.ctx),
      listMediaSnapshots(auth.ctx),
    ]);

  const resolved = resolveEffectiveDailyRecords({
    pages,
    dailyRecords: allDailyRecords,
    stories: allStories,
    media: allReels,
    snapshots: allSnapshots,
    startDateKey: fetchStartKey,
    endDateKey: fetchEndKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });

  const effectiveDailyRecords = resolved.records;
  const recordByPageAndDate = resolved.byPageDate;
  const dayReelsLookup = buildDayReelsLookup({
    reels: allReels,
    snapshots: allSnapshots,
    timeZone: config.timezone,
  });
  const trailDates = listDateKeysBetween(trailStartKey, dateKey);

  const deadlineState = getDailyDeadlineState({
    dateKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    now,
  });
  const {
    start: dayStartUtc,
    cutoff: dayCutoffUtc,
  } = getDayComplianceWindowUtc(
    dateKey,
    config.timezone,
    config.daily_cutoff_hour,
    config.manager_review_time
  );
  const lockUtc = new Date(
    dayCutoffUtc.getTime() + config.day_grace_hours * 3_600_000
  );
  const cutoffPassed = deadlineState.cutoffPassed;

  const rows = await Promise.all(
    pages.map(async (page) => {
      const existing = recordByPageAndDate.get(`${page.id}:${dateKey}`);

      let storiesCount: number;
      let reelsCount: number;
      let storyMin: number;
      let reelMin: number;
      let reelViewsThatDay: number | null;
      let status: "complete" | "partial" | "missed" | "incomplete";
      let lockedAt: string | null;

      if (existing && (!isToday || existing.locked_at !== null)) {
        storiesCount = existing.stories_count;
        reelsCount = existing.reels_count;
        storyMin = existing.story_min;
        reelMin = existing.reel_min;
        reelViewsThatDay = existing.reel_views_that_day;
        status = existing.status;
        lockedAt = existing.locked_at;
      } else {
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
          isLiveToday: isToday && !cutoffPassed,
        });
        storiesCount = computed.storiesCount;
        reelsCount = computed.reelsCount;
        storyMin = computed.storyMin;
        reelMin = computed.reelMin;
        reelViewsThatDay = computed.reelViewsThatDay;
        status = computed.status;
        lockedAt = existing?.locked_at ?? null;
      }

      const cycleMetrics = computePageCycleMetrics({
        page,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        dailyRecords: effectiveDailyRecords,
        reels: allReels,
        snapshots: allSnapshots,
        cycle,
      });

      const recent7d = trailDates.map((dk) => {
        if (dk === dateKey) {
          return { date: dk, status };
        }
        const rec = recordByPageAndDate.get(`${page.id}:${dk}`);
        return { date: dk, status: rec?.status ?? null };
      });

      const storiesShort = Math.max(0, storyMin - storiesCount);
      const reelsShort = Math.max(0, reelMin - reelsCount);
      const dayReels = getReelsForPageDate(
        dayReelsLookup,
        page.id,
        dateKey,
        existing && !isToday ? existing.reel_ids : null
      );
      const dayPosts = getPostsForPageDate(dayReelsLookup, page.id, dateKey);
      const carouselsCount = dayPosts.filter(
        (p) => p.content_kind === "carousel"
      ).length;
      const singlePostsCount = dayPosts.filter(
        (p) => p.content_kind === "post"
      ).length;
      const postMin = page.post_min ?? config.default_post_min;

      return {
        page_id: page.id,
        city_name: page.city_name,
        owner_label: page.owner_label,
        username: page.username,
        account_status: page.status,
        last_sync_at: page.last_sync_at,
        date: dateKey,
        stories_count: storiesCount,
        reels_count: reelsCount,
        posts_count: dayPosts.length,
        carousels_count: carouselsCount,
        single_posts_count: singlePostsCount,
        story_min: storyMin,
        reel_min: reelMin,
        post_min: postMin,
        stories_short: storiesShort,
        reels_short: reelsShort,
        stories_done: storiesCount >= storyMin,
        reels_done: reelsCount >= reelMin,
        reel_views_that_day: reelViewsThatDay,
        reels: dayReels,
        posts: dayPosts,
        status,
        locked_at: lockedAt,
        is_behind: status === "partial" || status === "missed",
        recent_7d: recent7d,
        cycle_reel_views: cycleMetrics.cycleReelViews,
        cycle_views_gained: cycleMetrics.cycleViewsGained,
        cycle_reels_count: cycleMetrics.totalReels,
        cycle_posts_count: cycleMetrics.feedPostsPublishedInCycle,
        cycle_completion_pct: cycleMetrics.completionPct,
        monthly_views_target: cycleMetrics.monthlyViewsTarget,
        target_progress_pct: cycleMetrics.targetProgressPct,
        projected_cycle_views: cycleMetrics.projectedCycleViews,
      };
    })
  );

  const overallMonthlyViews = computeMonthlyReelViews({
    reels: allReels,
    snapshots: allSnapshots,
    cycle,
  });

  const counts = {
    total: rows.length,
    complete: rows.filter((r) => r.status === "complete").length,
    partial: rows.filter((r) => r.status === "partial").length,
    missed: rows.filter((r) => r.status === "missed").length,
    incomplete: rows.filter((r) => r.status === "incomplete").length,
    storiesDone: rows.filter((r) => r.stories_done).length,
    reelsDone: rows.filter((r) => r.reels_done).length,
    totalStories: rows.reduce((s, r) => s + r.stories_count, 0),
    totalStoriesTarget: rows.reduce((s, r) => s + r.story_min, 0),
    totalReels: rows.reduce((s, r) => s + r.reels_count, 0),
    totalReelsTarget: rows.reduce((s, r) => s + r.reel_min, 0),
    totalPosts: rows.reduce((s, r) => s + r.posts_count, 0),
    totalCarousels: rows.reduce((s, r) => s + r.carousels_count, 0),
    totalSinglePosts: rows.reduce((s, r) => s + r.single_posts_count, 0),
  };

  return NextResponse.json({
    dateKey,
    todayKey,
    isToday,
    timezone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    managerReviewTime: config.manager_review_time,
    graceHours: config.day_grace_hours,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    dayWindow: {
      phase: deadlineState.phase,
      startIso: dayStartUtc.toISOString(),
      autoRefreshStartIso: deadlineState.autoRefreshStartIso,
      deadlineIso: dayCutoffUtc.toISOString(),
      lockIso: lockUtc.toISOString(),
      msUntilAutoRefresh: deadlineState.msUntilAutoRefresh,
      msUntilDeadline: deadlineState.msUntilDeadline,
      inAutoRefreshWindow: deadlineState.inAutoRefreshWindow,
      cutoffPassed,
    },
    cycle: {
      label: cycle.label,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
      elapsedDays: cycle.elapsedDays,
      totalDays: cycle.totalDays,
      fleetCycleReelViews: overallMonthlyViews.cycleReelViews,
      fleetCycleViewsGained: overallMonthlyViews.cycleViewsGained,
    },
    isAdmin: auth.user.role === "admin",
    counts,
    rows,
  });
}
