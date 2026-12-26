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
import type { MonthlySnapshot } from "@/lib/db/types";
import { computeMonthEndSnapshotForPage } from "@/lib/jobs/close-month";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
} from "@/lib/metrics/timezone";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

interface MonthAggregate {
  status: "locked" | "live" | "empty";
  reelsPublished: number;
  storiesPublished: number;
  reelViews: number | null;
  viewsGained: number | null;
  lateViewsFromOlderReels: number | null;
  followersGained: number | null;
  completionPct: number | null;
  daysComplete: number;
  countableDays: number;
}

function pctDelta(curr: number | null, prev: number | null): number | null {
  if (curr === null || prev === null || prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

function aggregateSnapshots(
  snaps: Array<Omit<MonthlySnapshot, "id" | "created_at" | "updated_at">>,
  status: "locked" | "live" | "empty"
): MonthAggregate {
  if (snaps.length === 0) {
    return {
      status: "empty",
      reelsPublished: 0,
      storiesPublished: 0,
      reelViews: null,
      viewsGained: null,
      lateViewsFromOlderReels: null,
      followersGained: null,
      completionPct: null,
      daysComplete: 0,
      countableDays: 0,
    };
  }

  let reelsPublished = 0;
  let storiesPublished = 0;
  let reelViews = 0;
  let hasViews = false;
  let viewsGained = 0;
  let hasGained = false;
  let followersGained = 0;
  let hasFollowers = false;
  let daysComplete = 0;
  let countableDays = 0;

  for (const s of snaps) {
    reelsPublished += s.reels_published;
    storiesPublished += s.stories_published;
    daysComplete += s.days_complete;
    countableDays += s.days_complete + s.days_partial + s.days_missed;
    if (s.month_end_reel_views !== null) {
      reelViews += s.month_end_reel_views;
      hasViews = true;
    }
    if (s.month_end_views_gained !== null) {
      viewsGained += s.month_end_views_gained;
      hasGained = true;
    }
    if (s.followers_gained !== null) {
      followersGained += s.followers_gained;
      hasFollowers = true;
    }
  }

  const finalReelViews = hasViews ? reelViews : null;
  const finalViewsGained = hasGained ? viewsGained : null;
  const lateViewsFromOlderReels =
    finalViewsGained !== null && finalReelViews !== null
      ? Math.max(0, finalViewsGained - finalReelViews)
      : null;

  return {
    status,
    reelsPublished,
    storiesPublished,
    reelViews: finalReelViews,
    viewsGained: finalViewsGained,
    lateViewsFromOlderReels,
    followersGained: hasFollowers ? followersGained : null,
    completionPct:
      countableDays > 0
        ? Math.round((daysComplete / countableDays) * 1000) / 10
        : null,
    daysComplete,
    countableDays,
  };
}

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [
    config,
    pages,
    allMonthlySnapshots,
    dailyRecords,
    stories,
    reels,
    mediaSnapshots,
    followerSnapshots,
  ] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listMonthlySnapshots(auth.ctx),
    listDailyRecords(auth.ctx),
    listStories(auth.ctx),
    listMedia(auth.ctx, { productType: "REELS" }),
    listMediaSnapshots(auth.ctx),
    listFollowerSnapshots(auth.ctx),
  ]);

  const now = new Date();
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const availableYearsSet = new Set<number>([
    activeCycle.year,
    activeCycle.year - 1,
  ]);
  for (const ms of allMonthlySnapshots) {
    availableYearsSet.add(ms.year);
  }
  const availableYears = Array.from(availableYearsSet).sort((a, b) => b - a);

  const url = new URL(request.url);
  const year = Number(url.searchParams.get("year") || activeCycle.year);
  const compareYear = Number(url.searchParams.get("compareYear") || year - 1);
  const pageIdFilter = url.searchParams.get("pageId") || "";

  const scopedPages = pageIdFilter
    ? pages.filter((p) => p.id === pageIdFilter)
    : pages;

  // Build lookup: `${pageId}:${year}-${month}` -> MonthlySnapshot (or live computed for activeCycle)
  const snapshotByKey = new Map<
    string,
    {
      snap: Omit<MonthlySnapshot, "id" | "created_at" | "updated_at">;
      status: "locked" | "live";
    }
  >();

  for (const ms of allMonthlySnapshots) {
    snapshotByKey.set(`${ms.page_id}:${ms.year}-${ms.month}`, {
      snap: ms,
      status: "locked",
    });
  }

  // Always compute the live active month (e.g. Dec 2026) if not locked yet
  const activeCycleWindow = getCycleWindowForMonth(
    activeCycle.year,
    activeCycle.month,
    config.month_start_day,
    config.timezone,
    now
  );
  for (const page of pages) {
    const key = `${page.id}:${activeCycle.year}-${activeCycle.month}`;
    if (!snapshotByKey.has(key)) {
      const liveSnap = computeMonthEndSnapshotForPage({
        page,
        cycle: activeCycleWindow,
        dailyRecords,
        stories,
        reels,
        mediaSnapshots,
        followerSnapshots,
        lockedAtIso: now.toISOString(),
      });
      snapshotByKey.set(key, { snap: liveSnap, status: "live" });
    }
  }

  const getMonthDataForYear = (targetYear: number, monthNum: number) => {
    const snaps: Array<
      Omit<MonthlySnapshot, "id" | "created_at" | "updated_at">
    > = [];
    let hasLive = false;
    let hasLocked = false;
    for (const page of scopedPages) {
      const entry = snapshotByKey.get(`${page.id}:${targetYear}-${monthNum}`);
      if (entry) {
        snaps.push(entry.snap);
        if (entry.status === "live") hasLive = true;
        else hasLocked = true;
      }
    }
    const status: "locked" | "live" | "empty" =
      snaps.length === 0 ? "empty" : hasLive ? "live" : hasLocked ? "locked" : "empty";
    return aggregateSnapshots(snaps, status);
  };

  // 12-Month Side-by-Side Comparison (Jan..Dec)
  const months = Array.from({ length: 12 }, (_, idx) => {
    const monthNum = idx + 1;
    const primary = getMonthDataForYear(year, monthNum);
    const compare = getMonthDataForYear(compareYear, monthNum);
    return {
      month: monthNum,
      label: SHORT_MONTHS[idx],
      primary,
      compare,
      viewsYoyPct: pctDelta(primary.reelViews, compare.reelViews),
      gainedYoyPct: pctDelta(primary.viewsGained, compare.viewsGained),
      reelsYoyPct: pctDelta(
        primary.reelsPublished > 0 ? primary.reelsPublished : null,
        compare.reelsPublished > 0 ? compare.reelsPublished : null
      ),
      followersYoyPct: pctDelta(
        primary.followersGained,
        compare.followersGained
      ),
    };
  });

  // Full-Year Aggregates (Primary vs Compare)
  const sumYear = (side: "primary" | "compare") => {
    let reelViews = 0;
    let hasViews = false;
    let viewsGained = 0;
    let hasGained = false;
    let lateViewsFromOlderReels = 0;
    let hasLate = false;
    let reelsPublished = 0;
    let storiesPublished = 0;
    let followersGained = 0;
    let hasFollowers = false;
    let daysComplete = 0;
    let countableDays = 0;
    let lockedMonths = 0;
    let liveMonths = 0;

    for (const m of months) {
      const d = m[side];
      if (d.status === "empty") continue;
      if (d.status === "locked") lockedMonths++;
      if (d.status === "live") liveMonths++;
      reelsPublished += d.reelsPublished;
      storiesPublished += d.storiesPublished;
      daysComplete += d.daysComplete;
      countableDays += d.countableDays;
      if (d.reelViews !== null) {
        reelViews += d.reelViews;
        hasViews = true;
      }
      if (d.viewsGained !== null) {
        viewsGained += d.viewsGained;
        hasGained = true;
      }
      if (d.lateViewsFromOlderReels !== null) {
        lateViewsFromOlderReels += d.lateViewsFromOlderReels;
        hasLate = true;
      }
      if (d.followersGained !== null) {
        followersGained += d.followersGained;
        hasFollowers = true;
      }
    }

    return {
      reelViews: hasViews ? reelViews : null,
      viewsGained: hasGained ? viewsGained : null,
      lateViewsFromOlderReels: hasLate ? lateViewsFromOlderReels : null,
      reelsPublished,
      storiesPublished,
      followersGained: hasFollowers ? followersGained : null,
      completionPct:
        countableDays > 0
          ? Math.round((daysComplete / countableDays) * 1000) / 10
          : null,
      lockedMonths,
      liveMonths,
      monthsWithData: lockedMonths + liveMonths,
    };
  };

  const primaryTotal = sumYear("primary");
  const compareTotal = sumYear("compare");

  // Per-Page Full-Year Comparison (all 15 pages)
  const perPage = pages
    .map((page) => {
      const collectForPageYear = (y: number) => {
        const list: Array<
          Omit<MonthlySnapshot, "id" | "created_at" | "updated_at">
        > = [];
        for (let m = 1; m <= 12; m++) {
          const entry = snapshotByKey.get(`${page.id}:${y}-${m}`);
          if (entry) list.push(entry.snap);
        }
        return aggregateSnapshots(list, list.length > 0 ? "locked" : "empty");
      };

      const pYear = collectForPageYear(year);
      const cYear = collectForPageYear(compareYear);
      return {
        pageId: page.id,
        cityName: page.city_name,
        username: page.username,
        ownerLabel: page.owner_label,
        primary: pYear,
        compare: cYear,
        viewsYoyPct: pctDelta(pYear.reelViews, cYear.reelViews),
        gainedYoyPct: pctDelta(pYear.viewsGained, cYear.viewsGained),
        reelsYoyPct: pctDelta(
          pYear.reelsPublished > 0 ? pYear.reelsPublished : null,
          cYear.reelsPublished > 0 ? cYear.reelsPublished : null
        ),
        followersYoyPct: pctDelta(
          pYear.followersGained,
          cYear.followersGained
        ),
      };
    })
    .sort((a, b) => (b.primary.reelViews ?? -1) - (a.primary.reelViews ?? -1));

  return NextResponse.json({
    year,
    compareYear,
    availableYears,
    selectedPageId: pageIdFilter,
    activeMonth: { year: activeCycle.year, month: activeCycle.month },
    pages: pages.map((p) => ({
      id: p.id,
      city_name: p.city_name,
      username: p.username,
    })),
    totals: {
      primary: primaryTotal,
      compare: compareTotal,
      viewsYoyPct: pctDelta(primaryTotal.reelViews, compareTotal.reelViews),
      gainedYoyPct: pctDelta(
        primaryTotal.viewsGained,
        compareTotal.viewsGained
      ),
      reelsYoyPct: pctDelta(
        primaryTotal.reelsPublished > 0 ? primaryTotal.reelsPublished : null,
        compareTotal.reelsPublished > 0 ? compareTotal.reelsPublished : null
      ),
      followersYoyPct: pctDelta(
        primaryTotal.followersGained,
        compareTotal.followersGained
      ),
      storiesYoyPct: pctDelta(
        primaryTotal.storiesPublished > 0 ? primaryTotal.storiesPublished : null,
        compareTotal.storiesPublished > 0 ? compareTotal.storiesPublished : null
      ),
    },
    months,
    perPage,
  });
}
