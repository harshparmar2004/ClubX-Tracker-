import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listDailyRecords,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import {
  buildDayReelsLookup,
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  getDayComplianceWindowUtc,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [config, pages, stories, reels, snapshots] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
  ]);

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const url = new URL(request.url);
  const yearParam = Number(url.searchParams.get("year") || activeCycle.year);
  const monthParam = Number(url.searchParams.get("month") || activeCycle.month);
  const startDateParam = url.searchParams.get("startDate");
  const endDateParam = url.searchParams.get("endDate");
  const statusParam = url.searchParams.get("status") || "";
  const pageIdsParam = url.searchParams.get("pageIds") || "";
  const below80 = url.searchParams.get("below80") === "true";
  const missedOnly = url.searchParams.get("missedOnly") === "true";

  const cycle = getCycleWindowForMonth(
    yearParam,
    monthParam,
    config.month_start_day,
    config.timezone,
    now
  );

  const effectiveStart =
    startDateParam && /^\d{4}-\d{2}-\d{2}$/.test(startDateParam)
      ? startDateParam
      : cycle.startDateKey;
  const effectiveEnd =
    endDateParam && /^\d{4}-\d{2}-\d{2}$/.test(endDateParam)
      ? endDateParam
      : cycle.endDateKey;

  const selectedPageIds = pageIdsParam
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const persistedRecords = await listDailyRecords(auth.ctx, {
    startDate: effectiveStart,
    endDate: effectiveEnd,
    pageIds: selectedPageIds.length > 0 ? selectedPageIds : undefined,
  });

  const filteredPages =
    selectedPageIds.length > 0
      ? pages.filter((p) => selectedPageIds.includes(p.id))
      : pages;
  const pageMap = new Map(pages.map((p) => [p.id, p]));

  const { cutoff: todayCutoffUtc } = getDayComplianceWindowUtc(
    todayKey,
    config.timezone,
    config.daily_cutoff_hour,
    config.manager_review_time
  );
  const cutoffPassedToday = now.getTime() >= todayCutoffUtc.getTime();
  const includesCurrentToday =
    todayKey >= effectiveStart && todayKey <= effectiveEnd;

  const resolvedClosed = resolveEffectiveDailyRecords({
    pages: filteredPages,
    dailyRecords: persistedRecords,
    stories,
    media: reels,
    snapshots,
    startDateKey: effectiveStart,
    endDateKey: effectiveEnd,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
    includeToday: false,
    cutoffPassedToday,
  });

  const resolvedWithToday = includesCurrentToday
    ? resolveEffectiveDailyRecords({
        pages: filteredPages,
        dailyRecords: persistedRecords,
        stories,
        media: reels,
        snapshots,
        startDateKey: effectiveStart,
        endDateKey: effectiveEnd,
        todayKey,
        timeZone: config.timezone,
        dailyCutoffHour: config.daily_cutoff_hour,
        hardDeadlineTime: config.manager_review_time,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        includeToday: true,
        cutoffPassedToday,
      })
    : resolvedClosed;

  // Closed days drive Monthly Summary compliance (matching Overview & Monthly Views);
  // Calendar + Daily Table also display today's live activity when viewing the active month.
  const closedRecords = resolvedClosed.records;
  const allRecords = resolvedWithToday.records.filter(
    (r) =>
      r.date < todayKey ||
      r.stories_count > 0 ||
      r.reels_count > 0 ||
      r.posts_count > 0 ||
      cutoffPassedToday
  );

  // Monthly Summary per page
  let summaryRows = filteredPages.map((page) =>
    computePageCycleMetrics({
      page,
      defaultStoryMin: config.default_story_min,
      defaultReelMin: config.default_reel_min,
      dailyRecords: closedRecords,
      reels,
      snapshots,
      cycle,
    })
  );

  if (below80) {
    summaryRows = summaryRows.filter(
      (s) => s.completionPct !== null && s.completionPct < 80
    );
  }
  if (missedOnly) {
    summaryRows = summaryRows.filter((s) => s.daysMissed > 0);
  }

  const allowedSummaryPageIds = new Set(summaryRows.map((s) => s.pageId));
  const dayReelsLookup = buildDayReelsLookup({
    reels,
    snapshots,
    timeZone: config.timezone,
  });

  // Table rows (1 row per page per day)
  const tableRows = allRecords
    .filter((r) => {
      if (below80 && !allowedSummaryPageIds.has(r.page_id)) return false;
      if (missedOnly && r.status !== "missed") return false;
      if (statusParam && r.status !== statusParam) return false;
      return true;
    })
    .map((r) => {
      const p = pageMap.get(r.page_id);
      const dayPosts = getPostsForPageDate(dayReelsLookup, r.page_id, r.date);
      return {
        ...r,
        city_name: p?.city_name ?? "Unknown",
        username: p?.username ?? null,
        owner_label: p?.owner_label ?? "",
        posts_count: dayPosts.length,
        carousels_count: dayPosts.filter((x) => x.content_kind === "carousel")
          .length,
        single_posts_count: dayPosts.filter((x) => x.content_kind === "post")
          .length,
        reels: getReelsForPageDate(dayReelsLookup, r.page_id, r.date, r.reel_ids),
        posts: dayPosts,
      };
    });

  // Calendar grid dates
  const calendarDates = listDateKeysBetween(cycle.startDateKey, cycle.endDateKey);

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
    todayKey,
    timezone: config.timezone,
    monthStartDay: config.month_start_day,
    pages: pages.map((p) => ({
      id: p.id,
      city_name: p.city_name,
      username: p.username,
      owner_label: p.owner_label,
    })),
    calendarDates,
    summaryRows,
    tableRows,
  });
}
