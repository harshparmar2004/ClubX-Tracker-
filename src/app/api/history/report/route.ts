import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  getPageSafeById,
  listDailyRecords,
  listMedia,
  listMediaSnapshots,
} from "@/lib/db/repository";
import { computePageCycleMetrics } from "@/lib/metrics/analytics";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  listDateKeysBetween,
} from "@/lib/metrics/timezone";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const pageId = url.searchParams.get("pageId");
  if (!pageId) {
    return NextResponse.json(
      { error: "pageId query parameter is required." },
      { status: 400 }
    );
  }

  const [config, page] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    getPageSafeById(auth.ctx, pageId),
  ]);
  if (!page) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  const now = new Date();
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const year = Number(url.searchParams.get("year") || activeCycle.year);
  const month = Number(url.searchParams.get("month") || activeCycle.month);

  const currentCycle = getCycleWindowForMonth(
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

  const [dailyRecords, reels] = await Promise.all([
    listDailyRecords(auth.ctx, {
      pageId,
      startDate: prevCycle.startDateKey,
      endDate: currentCycle.endDateKey,
    }),
    listMedia(auth.ctx, { pageId, productType: "REELS" }),
  ]);

  const snapshots =
    reels.length > 0
      ? await listMediaSnapshots(auth.ctx, {
          mediaIds: reels.map((r) => r.id),
        })
      : [];

  const currentMetrics = computePageCycleMetrics({
    page,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    dailyRecords,
    reels,
    snapshots,
    cycle: currentCycle,
  });

  const previousMetrics = computePageCycleMetrics({
    page,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    dailyRecords,
    reels,
    snapshots,
    cycle: prevCycle,
  });

  const currentCycleRecords = dailyRecords
    .filter(
      (d) =>
        d.date >= currentCycle.startDateKey &&
        d.date <= currentCycle.endDateKey
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  // Missed & partial dates with exact shortfall breakdown
  const shortfallDays = currentCycleRecords
    .filter((d) => d.status === "missed" || d.status === "partial")
    .map((d) => ({
      date: d.date,
      status: d.status,
      stories_count: d.stories_count,
      story_min: d.story_min,
      stories_short: Math.max(0, d.story_min - d.stories_count),
      reels_count: d.reels_count,
      reel_min: d.reel_min,
      reels_short: Math.max(0, d.reel_min - d.reels_count),
    }));

  const calendarDates = listDateKeysBetween(
    currentCycle.startDateKey,
    currentCycle.endDateKey
  );

  return NextResponse.json({
    page,
    timezone: config.timezone,
    cycle: {
      label: currentCycle.label,
      year: currentCycle.year,
      month: currentCycle.month,
      startDateKey: currentCycle.startDateKey,
      endDateKey: currentCycle.endDateKey,
      elapsedDays: currentCycle.elapsedDays,
      totalDays: currentCycle.totalDays,
    },
    previousCycleLabel: prevCycle.label,
    metrics: currentMetrics,
    previousMetrics,
    calendarDates,
    records: currentCycleRecords,
    shortfallDays,
  });
}
