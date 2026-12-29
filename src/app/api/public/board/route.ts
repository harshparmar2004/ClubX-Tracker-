import { NextResponse } from "next/server";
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
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import {
  computeDailyLevel,
  computeDailyWorkPercent,
} from "@/lib/metrics/levels";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getDailyDeadlineState,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const SYSTEM_CTX = { role: "system" as const, userId: null };

/**
 * Strictly read-only, sanitized public Company Live Board endpoint.
 * Exposes ONLY non-sensitive daily team progress metrics & public Instagram permalinks.
 * NEVER returns Meta tokens, IG user IDs, secrets, admin emails, or internal error traces.
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = checkRateLimit({
    key: `public_board:${ip}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again in a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const config = await getAppConfigPublic(SYSTEM_CTX);
  ensureDeadlineSchedulerStarted();
  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const url = new URL(request.url);
  const requestedDate = url.searchParams.get("date");
  const dateKey =
    requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && requestedDate <= todayKey
      ? requestedDate
      : todayKey;
  const isToday = dateKey === todayKey;

  const cycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const trailStartKey = addDaysToDateKey(dateKey, -6);
  const fetchStartKey =
    trailStartKey < cycle.startDateKey ? trailStartKey : cycle.startDateKey;
  const fetchEndKey =
    dateKey > cycle.endDateKey ? dateKey : cycle.endDateKey;

  const [pages, allDailyRecords, allStories, allMedia, allSnapshots] =
    await Promise.all([
      listPagesSafe(SYSTEM_CTX),
      listDailyRecords(SYSTEM_CTX, {
        startDate: fetchStartKey,
        endDate: fetchEndKey,
      }),
      listStories(SYSTEM_CTX),
      listMedia(SYSTEM_CTX),
      listMediaSnapshots(SYSTEM_CTX),
    ]);

  const resolved = resolveEffectiveDailyRecords({
    pages,
    dailyRecords: allDailyRecords,
    stories: allStories,
    media: allMedia,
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
    reels: allMedia,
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
  const cutoffPassed = deadlineState.cutoffPassed;
  const msUntilDeadline = deadlineState.msUntilDeadline;

  const rawRows = await Promise.all(
    pages.map(async (page) => {
      const existing = recordByPageAndDate.get(`${page.id}:${dateKey}`);

      let storiesCount: number;
      let reelsCount: number;
      let storyMin: number;
      let reelMin: number;
      let status: "complete" | "partial" | "missed" | "incomplete";

      if (existing && (!isToday || existing.locked_at !== null)) {
        storiesCount = existing.stories_count;
        reelsCount = existing.reels_count;
        storyMin = existing.story_min;
        reelMin = existing.reel_min;
        status = existing.status;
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
        status = computed.status;
      }

      const cycleMetrics = computePageCycleMetrics({
        page,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        dailyRecords: effectiveDailyRecords,
        reels: allMedia,
        snapshots: allSnapshots,
        cycle,
      });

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

      const recent7d = trailDates.map((dk) => {
        if (dk === dateKey) return { date: dk, status };
        const rec = recordByPageAndDate.get(`${page.id}:${dk}`);
        return { date: dk, status: rec?.status ?? null };
      });
      const days7dMet = recent7d.filter((d) => d.status === "complete").length;
      const days7dCountable = recent7d.filter(
        (d) => d.status !== null && d.status !== "incomplete"
      ).length;

      const dailyWorkPct = computeDailyWorkPercent({
        storiesCount,
        storyMin,
        reelsCount,
        reelMin,
      });
      const dailyLevel = computeDailyLevel({
        storiesCount,
        storyMin,
        reelsCount,
        reelMin,
        status,
      });

      const contentLinks = [...dayReels, ...dayPosts]
        .filter((item) => Boolean(item.permalink))
        .map((item) => ({
          id: item.id,
          permalink: item.permalink,
          content_kind: item.content_kind,
          posted_at: item.posted_at,
          views: item.views,
        }));

      return {
        page_key: page.id,
        city_name: page.city_name,
        owner_label: page.owner_label || "Unassigned",
        username: page.username,
        stories_count: storiesCount,
        story_min: storyMin,
        stories_done: storiesCount >= storyMin,
        reels_count: reelsCount,
        reel_min: reelMin,
        reels_done: reelsCount >= reelMin,
        carousels_count: carouselsCount,
        single_posts_count: singlePostsCount,
        posts_count: carouselsCount + singlePostsCount,
        status,
        daily_work_pct: dailyWorkPct,
        level: dailyLevel,
        content_links: contentLinks,
        recent_7d: recent7d,
        days_7d_met: days7dMet,
        days_7d_countable: days7dCountable,
        monthly_views: cycleMetrics.cycleReelViews,
        monthly_reels: cycleMetrics.reelsPublishedInCycle,
        monthly_compliance_pct: cycleMetrics.completionPct,
        monthly_days_met: cycleMetrics.daysComplete,
        monthly_countable_days: cycleMetrics.countableDays,
        last_sync_at: page.last_sync_at,
      };
    })
  );

  // Rank leaderboard: Level 4 -> 3 -> 2 -> 1, then daily work %, then stories+reels, then monthly views
  const rankedRows = [...rawRows]
    .sort((a, b) => {
      if (b.level.level !== a.level.level) return b.level.level - a.level.level;
      if (b.daily_work_pct !== a.daily_work_pct)
        return b.daily_work_pct - a.daily_work_pct;
      const doneDiff =
        b.stories_count + b.reels_count - (a.stories_count + a.reels_count);
      if (doneDiff !== 0) return doneDiff;
      const viewsDiff = (b.monthly_views ?? -1) - (a.monthly_views ?? -1);
      if (viewsDiff !== 0) return viewsDiff;
      return a.city_name.localeCompare(b.city_name);
    })
    .map((row, idx) => ({
      rank: idx + 1,
      ...row,
    }));

  const levelCounts = {
    level4: rankedRows.filter((r) => r.level.level === 4).length,
    level3: rankedRows.filter((r) => r.level.level === 3).length,
    level2: rankedRows.filter((r) => r.level.level === 2).length,
    level1: rankedRows.filter((r) => r.level.level === 1).length,
  };

  const storiesPosted = rankedRows.reduce((s, r) => s + r.stories_count, 0);
  const storiesTarget = rankedRows.reduce((s, r) => s + r.story_min, 0);
  const reelsPosted = rankedRows.reduce((s, r) => s + r.reels_count, 0);
  const reelsTarget = rankedRows.reduce((s, r) => s + r.reel_min, 0);
  const postsTotal = rankedRows.reduce((s, r) => s + r.posts_count, 0);
  const avgDailyPct =
    rankedRows.length > 0
      ? Math.round(
          rankedRows.reduce((s, r) => s + r.daily_work_pct, 0) /
            rankedRows.length
        )
      : 0;

  let lastSyncedAt: string | null = null;
  for (const r of rankedRows) {
    if (r.last_sync_at && (!lastSyncedAt || r.last_sync_at > lastSyncedAt)) {
      lastSyncedAt = r.last_sync_at;
    }
  }

  return NextResponse.json(
    {
      dateKey,
      todayKey,
      isToday,
      timezone: config.timezone,
      dailyCutoffHour: config.daily_cutoff_hour,
      managerReviewTime: config.manager_review_time,
      defaultStoryMin: config.default_story_min,
      defaultReelMin: config.default_reel_min,
      cycle: {
        label: cycle.label,
        year: cycle.year,
        month: cycle.month,
        startDateKey: cycle.startDateKey,
        endDateKey: cycle.endDateKey,
        elapsedDays: cycle.elapsedDays,
        totalDays: cycle.totalDays,
      },
      dayWindow: {
        phase: deadlineState.phase,
        inAutoRefreshWindow: deadlineState.inAutoRefreshWindow,
        cutoffPassed,
        msUntilAutoRefresh: deadlineState.msUntilAutoRefresh,
        msUntilDeadline,
        autoRefreshStartIso: deadlineState.autoRefreshStartIso,
        deadlineIso: deadlineState.deadlineIso,
      },
      lastSyncedAt,
      summary: {
        totalPages: rankedRows.length,
        completedCount: levelCounts.level4,
        storiesPosted,
        storiesTarget,
        reelsPosted,
        reelsTarget,
        postsTotal,
        avgDailyPct,
        levelCounts,
      },
      rows: rankedRows,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
