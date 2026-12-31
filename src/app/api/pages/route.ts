import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import {
  createOrUpsertPage,
  getAppConfigPublic,
  listDailyRecords,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import type { DailyStatus } from "@/lib/db/types";
import { computeDayForPage } from "@/lib/jobs/close-day";
import {
  buildDayReelsLookup,
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getDaysRemaining,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [config, pages, stories, reels, snapshots, dailyRecords] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
    listDailyRecords(auth.ctx),
  ]);

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);

  const url = new URL(request.url);
  const requestedEnd = url.searchParams.get("endDate");
  const endDateKey =
    requestedEnd &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedEnd) &&
    requestedEnd <= todayKey
      ? requestedEnd
      : todayKey;

  const start7Key = addDaysToDateKey(endDateKey, -6);
  const last7Dates = listDateKeysBetween(start7Key, endDateKey);

  // Prior 7-day window for Week-over-Week (WoW) delta
  const prevEndKey = addDaysToDateKey(start7Key, -1);
  const prevStartKey = addDaysToDateKey(prevEndKey, -6);
  const prev7Dates = listDateKeysBetween(prevStartKey, prevEndKey);

  const cycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const resolveStart =
    prevStartKey < cycle.startDateKey ? prevStartKey : cycle.startDateKey;
  const resolveEnd =
    endDateKey > cycle.endDateKey ? endDateKey : cycle.endDateKey;
  const resolved = resolveEffectiveDailyRecords({
    pages,
    dailyRecords,
    stories,
    media: reels,
    snapshots,
    startDateKey: resolveStart,
    endDateKey: resolveEnd,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });

  const recordByPageAndDate = resolved.byPageDate;
  const effectiveDailyRecords = resolved.records;
  const dayReelsLookup = buildDayReelsLookup({
    reels,
    snapshots,
    timeZone: config.timezone,
  });

  const enriched = await Promise.all(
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

      const effectiveStoryMin = page.story_min ?? config.default_story_min;
      const effectiveReelMin = page.reel_min ?? config.default_reel_min;

      const buildDayCell = (dateKey: string) => {
        const isToday = dateKey === todayKey;
        const dayPosts = getPostsForPageDate(dayReelsLookup, page.id, dateKey);
        const carouselsCount = dayPosts.filter(
          (p) => p.content_kind === "carousel"
        ).length;
        const singlePostsCount = dayPosts.filter(
          (p) => p.content_kind === "post"
        ).length;

        if (isToday) {
          const totalTasks = today.storyMin + today.reelMin;
          const doneTasks =
            Math.min(today.storiesCount, today.storyMin) +
            Math.min(today.reelsCount, today.reelMin);
          const workPct =
            today.status === "incomplete"
              ? null
              : totalTasks > 0
                ? Math.round((doneTasks / totalTasks) * 100)
                : 100;

          return {
            date: dateKey,
            is_today: true,
            stories_count: today.storiesCount,
            story_min: today.storyMin,
            reels_count: today.reelsCount,
            reel_min: today.reelMin,
            posts_count: dayPosts.length,
            carousels_count: carouselsCount,
            single_posts_count: singlePostsCount,
            status: today.status as DailyStatus,
            work_pct: workPct,
            reel_views: today.reelViewsThatDay,
            reels: getReelsForPageDate(dayReelsLookup, page.id, dateKey),
            posts: dayPosts,
          };
        }

        const rec = recordByPageAndDate.get(`${page.id}:${dateKey}`);
        if (!rec) {
          return {
            date: dateKey,
            is_today: false,
            stories_count: 0,
            story_min: effectiveStoryMin,
            reels_count: 0,
            reel_min: effectiveReelMin,
            posts_count: dayPosts.length,
            carousels_count: carouselsCount,
            single_posts_count: singlePostsCount,
            status: "incomplete" as DailyStatus,
            work_pct: null,
            reel_views: null,
            reels: getReelsForPageDate(dayReelsLookup, page.id, dateKey),
            posts: dayPosts,
          };
        }

        const totalTasks = rec.story_min + rec.reel_min;
        const doneTasks =
          Math.min(rec.stories_count, rec.story_min) +
          Math.min(rec.reels_count, rec.reel_min);
        const workPct =
          rec.status === "incomplete"
            ? null
            : totalTasks > 0
              ? Math.round((doneTasks / totalTasks) * 100)
              : 100;

        return {
          date: dateKey,
          is_today: false,
          stories_count: rec.stories_count,
          story_min: rec.story_min,
          reels_count: rec.reels_count,
          reel_min: rec.reel_min,
          posts_count: dayPosts.length,
          carousels_count: carouselsCount,
          single_posts_count: singlePostsCount,
          status: rec.status as DailyStatus,
          work_pct: workPct,
          reel_views: rec.reel_views_that_day,
          reels: getReelsForPageDate(
            dayReelsLookup,
            page.id,
            dateKey,
            rec.reel_ids
          ),
          posts: dayPosts,
        };
      };

      const last7Days = last7Dates.map(buildDayCell);
      const prev7Days = prev7Dates.map(buildDayCell);

      const summarizeWeek = (days: ReturnType<typeof buildDayCell>[]) => {
        let daysComplete = 0;
        let daysPartial = 0;
        let daysMissed = 0;
        let daysIncomplete = 0;
        let totalStories = 0;
        let totalStoriesTarget = 0;
        let totalReels = 0;
        let totalReelsTarget = 0;
        let totalPosts = 0;
        let totalCarousels = 0;
        let totalSinglePosts = 0;
        let workPctSum = 0;
        let workPctCount = 0;
        let viewsSum = 0;
        let hasViews = false;

        for (const d of days) {
          totalStories += d.stories_count;
          totalStoriesTarget += d.story_min;
          totalReels += d.reels_count;
          totalReelsTarget += d.reel_min;
          totalPosts += d.posts_count;
          totalCarousels += d.carousels_count;
          totalSinglePosts += d.single_posts_count;
          if (d.status === "complete") daysComplete++;
          else if (d.status === "partial") daysPartial++;
          else if (d.status === "missed") daysMissed++;
          else daysIncomplete++;

          if (d.work_pct !== null) {
            workPctSum += d.work_pct;
            workPctCount++;
          }
          if (d.reel_views !== null) {
            viewsSum += d.reel_views;
            hasViews = true;
          }
        }

        const countableDays = daysComplete + daysPartial + daysMissed;
        const completionPct =
          countableDays > 0
            ? Math.round((daysComplete / countableDays) * 1000) / 10
            : null;
        const avgWorkPct =
          workPctCount > 0 ? Math.round(workPctSum / workPctCount) : null;

        return {
          daysComplete,
          daysPartial,
          daysMissed,
          daysIncomplete,
          countableDays,
          completionPct,
          avgWorkPct,
          totalStories,
          totalStoriesTarget,
          totalReels,
          totalReelsTarget,
          totalPosts,
          totalCarousels,
          totalSinglePosts,
          reelViews7d: hasViews ? viewsSum : null,
        };
      };

      const currSummary = summarizeWeek(last7Days);
      const prevSummary = summarizeWeek(prev7Days);
      const wowDeltaPct =
        currSummary.completionPct !== null && prevSummary.completionPct !== null
          ? Math.round(
              (currSummary.completionPct - prevSummary.completionPct) * 10
            ) / 10
          : null;
      const wowWorkDeltaPct =
        currSummary.avgWorkPct !== null && prevSummary.avgWorkPct !== null
          ? Math.round(
              (currSummary.avgWorkPct - prevSummary.avgWorkPct) * 10
            ) / 10
          : null;

      return {
        ...page,
        token_days_left: getDaysRemaining(page.token_expires_at, now),
        effective_story_min: effectiveStoryMin,
        effective_reel_min: effectiveReelMin,
        today: {
          date: todayKey,
          stories_count: today.storiesCount,
          reels_count: today.reelsCount,
          story_min: today.storyMin,
          reel_min: today.reelMin,
          status: today.status,
          reel_views_that_day: today.reelViewsThatDay,
        },
        last7Days,
        last7Summary: {
          ...currSummary,
          prevCompletionPct: prevSummary.completionPct,
          wowDeltaPct,
          prevAvgWorkPct: prevSummary.avgWorkPct,
          wowWorkDeltaPct,
        },
        cycle: cycleMetrics,
      };
    })
  );

  return NextResponse.json({
    pages: enriched,
    last7Dates,
    endDateKey,
    todayKey,
    isCurrentWeek: endDateKey === todayKey,
    cycleLabel: cycle.label,
    timezone: config.timezone,
    isAdmin: auth.user.role === "admin",
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    city_name?: string;
    owner_label?: string;
    story_min?: number | null;
    reel_min?: number | null;
    monthly_views_target?: number | null;
  };

  if (!body.city_name || !body.city_name.trim()) {
    return NextResponse.json(
      { error: "City name is required." },
      { status: 400 }
    );
  }

  const page = await createOrUpsertPage(auth.ctx, {
    city_name: body.city_name.trim(),
    owner_label: (body.owner_label || "").trim(),
    status: "paused",
    story_min: body.story_min ?? null,
    reel_min: body.reel_min ?? null,
    monthly_views_target: body.monthly_views_target ?? null,
  });

  return NextResponse.json({ page }, { status: 201 });
}
