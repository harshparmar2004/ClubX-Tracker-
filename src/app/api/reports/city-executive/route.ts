import { NextResponse } from "next/server";
import { getSessionUser, toAccessContext } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import { classifyContentKind } from "@/lib/metrics/media";
import {
  addDaysToDateKey,
  getActiveCycleWindow,
  getCycleWindowForMonth,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const pageId = searchParams.get("pageId")?.trim();
  if (!pageId) {
    return NextResponse.json({ error: "pageId is required" }, { status: 400 });
  }

  const ctx = toAccessContext(user);
  const [config, pages] = await Promise.all([
    getAppConfigPublic(ctx),
    listPagesSafe(ctx),
  ]);
  const page = pages.find((p) => p.id === pageId);

  if (!page) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const yearParam = Number(searchParams.get("year"));
  const monthParam = Number(searchParams.get("month"));
  const cycle =
    Number.isInteger(yearParam) &&
    yearParam >= 2020 &&
    Number.isInteger(monthParam) &&
    monthParam >= 1 &&
    monthParam <= 12
      ? getCycleWindowForMonth(
          yearParam,
          monthParam,
          config.month_start_day,
          config.timezone,
          now
        )
      : getActiveCycleWindow(config.month_start_day, config.timezone, now);

  const start7Key = addDaysToDateKey(todayKey, -6);
  const last7Dates = listDateKeysBetween(start7Key, todayKey);
  const earliestWindow =
    start7Key < cycle.startDateKey ? start7Key : cycle.startDateKey;
  const effectiveCycleEnd =
    cycle.endDateKey < todayKey ? cycle.endDateKey : todayKey;

  const [stories, media, allSnapshots, dailyRecords, followerSnaps] =
    await Promise.all([
      listStories(ctx, { pageId: page.id }),
      listMedia(ctx, { pageId: page.id }),
      listMediaSnapshots(ctx),
      listDailyRecords(ctx, { pageId: page.id }),
      listFollowerSnapshots(ctx, { pageId: page.id }),
    ]);

  const mediaIdSet = new Set(media.map((m) => m.id));
  const snapshots = allSnapshots.filter((s) => mediaIdSet.has(s.media_id));

  const latestSnap = new Map<string, (typeof snapshots)[number]>();
  for (const s of snapshots) {
    const prev = latestSnap.get(s.media_id);
    if (!prev || s.captured_at > prev.captured_at) {
      latestSnap.set(s.media_id, s);
    }
  }

  const currentFollowers =
    followerSnaps.length > 0
      ? followerSnaps[followerSnaps.length - 1].followers_count
      : null;

  const resolved = resolveEffectiveDailyRecords({
    pages: [page],
    dailyRecords,
    stories,
    media,
    snapshots,
    startDateKey: earliestWindow,
    endDateKey: todayKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });

  const recordByDate = new Map(resolved.records.map((r) => [r.date, r]));
  const storyMin = page.story_min ?? config.default_story_min;
  const reelMin = page.reel_min ?? config.default_reel_min;

  // Count Carousels & Photo Posts per date for the audit log
  const feedCountByDate = new Map<string, { carousels: number; posts: number }>();
  const items = media.map((m) => {
    const snap = latestSnap.get(m.id);
    const kind = classifyContentKind(m);
    const dateKey = toDateKeyInTimezone(m.posted_at, config.timezone);
    if (kind === "carousel" || kind === "post") {
      const cur = feedCountByDate.get(dateKey) ?? { carousels: 0, posts: 0 };
      if (kind === "carousel") cur.carousels += 1;
      else cur.posts += 1;
      feedCountByDate.set(dateKey, cur);
    }
    const views = snap?.views ?? 0;
    const reach = snap?.reach ?? 0;
    const likes = snap?.likes ?? 0;
    const comments = snap?.comments ?? 0;
    const shares = snap?.shares ?? 0;
    const saved = snap?.saved ?? 0;
    return {
      id: m.id,
      dateKey,
      kind,
      views,
      reach,
      likes,
      comments,
      shares,
      saved,
      permalink: m.permalink,
      caption: m.caption,
    };
  });

  const cycleItems = items.filter(
    (i) => i.dateKey >= cycle.startDateKey && i.dateKey <= cycle.endDateKey
  );

  const summarize = (list: typeof items) => {
    const reels = list.filter((i) => i.kind === "reel");
    const carousels = list.filter((i) => i.kind === "carousel");
    const posts = list.filter((i) => i.kind === "post");
    const views = list.reduce((s, i) => s + i.views, 0);
    const reelViews = reels.reduce((s, i) => s + i.views, 0);
    const carouselViews = carousels.reduce((s, i) => s + i.views, 0);
    const postViews = posts.reduce((s, i) => s + i.views, 0);
    const reach = list.reduce((s, i) => s + i.reach, 0);
    const likes = list.reduce((s, i) => s + i.likes, 0);
    const comments = list.reduce((s, i) => s + i.comments, 0);
    const shares = list.reduce((s, i) => s + i.shares, 0);
    const saved = list.reduce((s, i) => s + i.saved, 0);
    const totalEng = likes + comments + shares + saved;
    const engRatePct =
      reach > 0 ? Math.round((totalEng / reach) * 1000) / 10 : 0;

    return {
      totalItems: list.length,
      reelsCount: reels.length,
      carouselsCount: carousels.length,
      postsCount: posts.length,
      views,
      reelViews,
      carouselViews,
      postViews,
      reach,
      likes,
      comments,
      shares,
      saved,
      totalEng,
      engRatePct,
      avgPerItem: list.length > 0 ? Math.round(views / list.length) : 0,
      avgPerReel: reels.length > 0 ? Math.round(reelViews / reels.length) : 0,
    };
  };

  const sortedDates = items.map((i) => i.dateKey).sort();
  const topCyclePosts = [...cycleItems]
    .sort((a, b) => b.views - a.views)
    .slice(0, 5);
  const topAllTimePosts = [...items]
    .sort((a, b) => b.views - a.views)
    .slice(0, 5);

  const buildDayRow = (dateKey: string) => {
    const rec = recordByDate.get(dateKey);
    const storiesCount = rec?.stories_count ?? 0;
    const reelsCount = rec?.reels_count ?? 0;
    const feed = feedCountByDate.get(dateKey) ?? { carousels: 0, posts: 0 };
    const workPct = Math.round(
      ((Math.min(storiesCount, storyMin) + Math.min(reelsCount, reelMin)) /
        Math.max(1, storyMin + reelMin)) *
        100
    );
    return {
      dateKey,
      isToday: dateKey === todayKey,
      storiesCount,
      storyMin,
      reelsCount,
      reelMin,
      carouselsCount: feed.carousels,
      postsCount: feed.posts,
      status: rec?.status ?? "missed",
      workPct,
    };
  };

  const last7Days = last7Dates.map(buildDayRow);

  const cycleDays = resolved.records
    .filter((r) => r.date >= cycle.startDateKey && r.date <= effectiveCycleEnd)
    .sort((a, b) => a.date.localeCompare(b.date));

  const cycleDayRows = cycleDays.map((r) => buildDayRow(r.date));
  const storiesCycle = cycleDays.reduce((s, r) => s + r.stories_count, 0);
  const daysComplete = cycleDays.filter((r) => r.status === "complete").length;
  const daysPartial = cycleDays.filter((r) => r.status === "partial").length;
  const daysMissed = cycleDays.filter((r) => r.status === "missed").length;
  const workDone = cycleDays.reduce(
    (s, r) =>
      s + Math.min(r.stories_count, storyMin) + Math.min(r.reels_count, reelMin),
    0
  );
  const workTarget = cycleDays.length * (storyMin + reelMin);
  const cycleWorkPct =
    workTarget > 0 ? Math.round((workDone / workTarget) * 1000) / 10 : 0;

  return NextResponse.json({
    generatedAt: now.toISOString(),
    todayKey,
    timezone: config.timezone,
    cycle: {
      label: cycle.label,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
    },
    page: {
      id: page.id,
      cityName: page.city_name,
      username: page.username,
      ownerLabel: page.owner_label,
      accountType: page.account_type,
      followers: currentFollowers,
      storyMin,
      reelMin,
      firstPostDate: sortedDates[0] ?? null,
    },
    cycleSummary: {
      ...summarize(cycleItems),
      storiesCycle,
      cycleWorkPct,
      trackedDays: cycleDays.length,
      daysComplete,
      daysPartial,
      daysMissed,
    },
    allTimeSummary: summarize(items),
    topCyclePosts,
    topAllTimePosts,
    last7Days,
    cycleDayRows,
  });
}
