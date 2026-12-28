import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
} from "@/lib/db/repository";
import { buildLatestSnapshotMap } from "@/lib/metrics/analytics";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  toDateKeyInTimezone,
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

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [config, pages, allReels, snapshots] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
    listMedia(auth.ctx),
    listMediaSnapshots(auth.ctx),
  ]);

  const now = new Date();
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") || "month"; // "month" | "history"
  const yearParam = Number(url.searchParams.get("year") || activeCycle.year);
  const monthParam = Number(url.searchParams.get("month") || activeCycle.month);
  const explorerPageId = url.searchParams.get("explorerPageId") || "";
  const explorerYearParam = url.searchParams.get("explorerYear") || ""; // "" = all years
  const explorerMonthParam = url.searchParams.get("explorerMonth") || ""; // "" = all months

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const latestMap = buildLatestSnapshotMap(snapshots);

  // Enrich all Reels, Carousels & Posts once with latest continuously updated insights & local year/month
  const allEnrichedReels = allReels
    .filter((m) => isTrackableFeedMedia(m))
    .map((m) => {
      const page = pageMap.get(m.page_id);
      const snap = latestMap.get(m.id);
      const contentKind = classifyContentKind(m);
      const localDateKey = toDateKeyInTimezone(
        new Date(m.posted_at),
        config.timezone
      );
      const [yStr, mStr] = localDateKey.split("-");
      const postedYear = Number(yStr);
      const postedMonth = Number(mStr);
      return {
        id: m.id,
        page_id: m.page_id,
        city_name: page?.city_name ?? "Unknown",
        username: page?.username ?? null,
        owner_label: page?.owner_label ?? "",
        media_product_type: m.media_product_type,
        media_type: m.media_type ?? null,
        content_kind: contentKind,
        posted_at: m.posted_at,
        posted_date: localDateKey,
        posted_year: postedYear,
        posted_month: postedMonth,
        month_label: `${SHORT_MONTHS[(postedMonth - 1) % 12]} ${postedYear}`,
        permalink: m.permalink,
        caption: m.caption,
        views: snap ? snap.views : null,
        reach: snap ? snap.reach : null,
        likes: snap ? snap.likes : null,
        saved: snap ? snap.saved : null,
        last_snapshot_at: snap ? snap.captured_at : null,
      };
    });

  // Collect available years & months across the dataset
  const yearSet = new Set<number>([activeCycle.year]);
  for (const r of allEnrichedReels) {
    yearSet.add(r.posted_year);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);

  // If caller is specifically querying the inline Page & History Explorer
  if (scope === "history") {
    const byPage = explorerPageId
      ? allEnrichedReels.filter((r) => r.page_id === explorerPageId)
      : allEnrichedReels;

    const filterYear = explorerYearParam ? Number(explorerYearParam) : null;
    const filterMonth = explorerMonthParam ? Number(explorerMonthParam) : null;

    const byYear = filterYear
      ? byPage.filter((r) => r.posted_year === filterYear)
      : byPage;

    // Monthly history breakdown cards (for selected page + selected year, or all years)
    const monthBuckets = new Map<
      string,
      {
        year: number;
        month: number;
        label: string;
        reelsCount: number;
        viewsSum: number;
        viewsCount: number;
        topViews: number | null;
      }
    >();

    for (const r of byYear) {
      const key = `${r.posted_year}-${String(r.posted_month).padStart(2, "0")}`;
      const bucket = monthBuckets.get(key) ?? {
        year: r.posted_year,
        month: r.posted_month,
        label: r.month_label,
        reelsCount: 0,
        viewsSum: 0,
        viewsCount: 0,
        topViews: null,
      };
      bucket.reelsCount++;
      if (r.views !== null) {
        bucket.viewsSum += r.views;
        bucket.viewsCount++;
        if (bucket.topViews === null || r.views > bucket.topViews) {
          bucket.topViews = r.views;
        }
      }
      monthBuckets.set(key, bucket);
    }

    const monthlyHistory = Array.from(monthBuckets.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([, b]) => ({
        year: b.year,
        month: b.month,
        label: b.label,
        reelsCount: b.reelsCount,
        totalViews: b.viewsCount > 0 ? b.viewsSum : null,
        avgViewsPerReel:
          b.viewsCount > 0 ? Math.round(b.viewsSum / b.viewsCount) : null,
        topReelViews: b.topViews,
      }));

    // Final reels matching Page + Year + Month
    const matchedReels = (
      filterMonth
        ? byYear.filter((r) => r.posted_month === filterMonth)
        : byYear
    ).sort((a, b) => {
      const va = a.views ?? -1;
      const vb = b.views ?? -1;
      if (vb !== va) return vb - va;
      return new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime();
    });

    // Per-page reel counts in the selected Year/Month (for dropdown labels)
    const countBase = allEnrichedReels.filter((r) => {
      if (filterYear && r.posted_year !== filterYear) return false;
      if (filterMonth && r.posted_month !== filterMonth) return false;
      return true;
    });
    const pageCounts: Record<string, number> = {};
    for (const r of countBase) {
      pageCounts[r.page_id] = (pageCounts[r.page_id] ?? 0) + 1;
    }

    return NextResponse.json({
      availableYears,
      monthlyHistory,
      pageCounts,
      reels: matchedReels,
    });
  }

  // Top Executive Monthly View (strictly active selected month)
  const cycle = getCycleWindowForMonth(
    yearParam,
    monthParam,
    config.month_start_day,
    config.timezone,
    now
  );
  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  const monthlyReels = allEnrichedReels
    .filter((r) => {
      const t = new Date(r.posted_at).getTime();
      return t >= startMs && t < endMs;
    })
    .sort((a, b) => {
      const va = a.views ?? -1;
      const vb = b.views ?? -1;
      if (vb !== va) return vb - va;
      return new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime();
    });

  const reelsByPage = new Map<string, typeof monthlyReels>();
  for (const r of monthlyReels) {
    const arr = reelsByPage.get(r.page_id) ?? [];
    arr.push(r);
    reelsByPage.set(r.page_id, arr);
  }

  const perPageSummary = pages
    .map((page) => {
      const list = reelsByPage.get(page.id) ?? [];
      let viewsSum = 0;
      let viewsCount = 0;
      let reachSum = 0;
      let hasReach = false;
      let likesSum = 0;
      let hasLikes = false;
      let savedSum = 0;
      let hasSaved = false;
      let topViews: number | null = null;

      for (const r of list) {
        if (r.views !== null) {
          viewsSum += r.views;
          viewsCount++;
          if (topViews === null || r.views > topViews) topViews = r.views;
        }
        if (r.reach !== null) {
          reachSum += r.reach;
          hasReach = true;
        }
        if (r.likes !== null) {
          likesSum += r.likes;
          hasLikes = true;
        }
        if (r.saved !== null) {
          savedSum += r.saved;
          hasSaved = true;
        }
      }

      const monthlyViews = viewsCount > 0 ? viewsSum : null;
      const avgViewsPerReel =
        monthlyViews !== null && viewsCount > 0
          ? Math.round(monthlyViews / viewsCount)
          : null;

      return {
        pageId: page.id,
        cityName: page.city_name,
        username: page.username,
        ownerLabel: page.owner_label,
        reelsPublished: list.length,
        monthlyViews,
        avgViewsPerReel,
        topReelViews: topViews,
        totalReach: hasReach ? reachSum : null,
        totalLikes: hasLikes ? likesSum : null,
        totalSaved: hasSaved ? savedSum : null,
        noDataCount: list.length - viewsCount,
      };
    })
    .sort((a, b) => (b.monthlyViews ?? -1) - (a.monthlyViews ?? -1));

  return NextResponse.json({
    cycle: {
      label: cycle.label,
      year: cycle.year,
      month: cycle.month,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
    },
    timezone: config.timezone,
    availableYears,
    pages: pages.map((p) => ({
      id: p.id,
      city_name: p.city_name,
      username: p.username,
      owner_label: p.owner_label,
    })),
    perPageSummary,
    reels: monthlyReels,
  });
}
