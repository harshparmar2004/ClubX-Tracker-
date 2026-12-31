import type {
  ContentKind,
  DailyRecord,
  MediaItem,
  MediaSnapshot,
  PageSafe,
} from "@/lib/db/types";
import { classifyContentKind, isTrackableFeedMedia } from "./media";
import { summarizeCompliance, type ComplianceSummary } from "./status";
import { toDateKeyInTimezone, type MonthlyCycleWindow } from "./timezone";

export interface DayReelLink {
  id: string;
  permalink: string | null;
  posted_at: string;
  caption: string | null;
  views: number | null;
  content_kind: ContentKind;
  media_type?: string | null;
}

export interface DayReelsLookup {
  byPageDate: Map<string, DayReelLink[]>;
  byId: Map<string, DayReelLink>;
  postsByPageDate: Map<string, DayReelLink[]>;
  allByPageDate: Map<string, DayReelLink[]>;
}

export interface ReelWithLatestMetrics {
  id: string;
  page_id: string;
  city_name: string;
  username: string | null;
  media_product_type: string;
  media_type: string | null;
  content_kind: ContentKind;
  posted_at: string;
  permalink: string | null;
  caption: string | null;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saved: number | null;
  last_snapshot_at: string | null;
  views_gained_in_cycle: number | null;
}

export interface PageCycleMetrics extends ComplianceSummary {
  pageId: string;
  cityName: string;
  ownerLabel: string;
  username: string | null;
  status: PageSafe["status"];
  storyMin: number;
  reelMin: number;
  postMin: number;
  /** Headline monthly views: sum of latest live views across ALL Reels + Carousels + Posts published in this month/cycle */
  cycleReelViews: number | null;
  /** Breakdown: views specifically on Reels published in cycle */
  cycleReelOnlyViews: number | null;
  /** Breakdown: views specifically on Carousels published in cycle */
  cycleCarouselViews: number | null;
  /** Breakdown: views specifically on Single Photo/Feed Posts published in cycle */
  cycleSinglePostViews: number | null;
  /** Breakdown: views specifically on Carousels & Photo Posts published in cycle */
  cycleFeedPostViews: number | null;
  /** Snapshot delta gained during cycle (retained for compatibility/analytics) */
  cycleViewsGained: number | null;
  /** Exact number of Reels published by this page in this month/cycle (incl. live today) */
  reelsPublishedInCycle: number;
  /** Carousels published in this month/cycle */
  carouselsPublishedInCycle: number;
  /** Single Photo/Video Feed Posts published in this month/cycle */
  postsPublishedInCycle: number;
  /** Combined Carousels + Photo Posts published in this month/cycle */
  feedPostsPublishedInCycle: number;
  /** Average latest views per item (Reels + Carousels + Posts) with view data in this month/cycle */
  avgViewsPerReel: number | null;
  /** Exact Reel-only average views (cycleReelOnlyViews / reelsWithViewData) */
  avgViewsPerReelOnly: number | null;
  /** Exact Carousel-only average views */
  avgViewsPerCarousel: number | null;
  /** Exact Single Post-only average views */
  avgViewsPerSinglePost: number | null;
  reelsWithViewData: number;
  reelsWithoutViewData: number;
  monthlyViewsTarget: number | null;
  targetProgressPct: number | null;
  projectedCycleViews: number | null;
}

/**
 * Returns the latest snapshot per media_id, respecting NULL vs 0 cleanly.
 */
export function buildLatestSnapshotMap(
  snapshots: MediaSnapshot[]
): Map<string, MediaSnapshot> {
  const map = new Map<string, MediaSnapshot>();
  for (const snap of snapshots) {
    const prev = map.get(snap.media_id);
    if (!prev || new Date(snap.captured_at).getTime() > new Date(prev.captured_at).getTime()) {
      map.set(snap.media_id, snap);
    }
  }
  return map;
}

/**
 * Computes BOTH monthly view figures for a set of reels & snapshots in a given cycle:
 * (a) headlineCycleReelViews: latest views of reels whose `posted_at` is inside [startUtc, endUtc)
 * (b) snapshotDeltaViewsGained: sum of views gained inside [startUtc, endUtc) across ALL reels
 *     (including older reels posted prior to the cycle!) by comparing the latest snapshot in the
 *     cycle against the baseline snapshot taken at or before `startUtc` (or 0 if posted in-cycle).
 */
export function computeMonthlyReelViews(params: {
  reels: MediaItem[];
  snapshots: MediaSnapshot[];
  cycle: MonthlyCycleWindow;
}): {
  cycleReelViews: number | null;
  cycleReelOnlyViews: number | null;
  cycleCarouselViews: number | null;
  cycleSinglePostViews: number | null;
  cycleFeedPostViews: number | null;
  cycleViewsGained: number | null;
  reelsPublishedInCycle: number;
  carouselsPublishedInCycle: number;
  postsPublishedInCycle: number;
  feedPostsPublishedInCycle: number;
  avgViewsPerReel: number | null;
  avgViewsPerReelOnly: number | null;
  avgViewsPerCarousel: number | null;
  avgViewsPerSinglePost: number | null;
  reelsWithViewData: number;
  reelsWithoutViewData: number;
  perReelDelta: Map<string, number | null>;
} {
  const { reels, snapshots, cycle } = params;
  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  const snapshotsByMedia = new Map<string, MediaSnapshot[]>();
  for (const s of snapshots) {
    const arr = snapshotsByMedia.get(s.media_id) ?? [];
    arr.push(s);
    snapshotsByMedia.set(s.media_id, arr);
  }
  for (const arr of snapshotsByMedia.values()) {
    arr.sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  }

  let headlineSum = 0;
  let hasAnyHeadlineData = false;
  let reelOnlyViewsSum = 0;
  let hasReelOnlyViews = false;
  let reelOnlyWithViewsCount = 0;
  let carouselViewsSum = 0;
  let hasCarouselViews = false;
  let carouselWithViewsCount = 0;
  let singlePostViewsSum = 0;
  let hasSinglePostViews = false;
  let singlePostWithViewsCount = 0;
  let feedPostViewsSum = 0;
  let hasFeedPostViews = false;

  let reelsPublishedInCycle = 0;
  let carouselsPublishedInCycle = 0;
  let postsPublishedInCycle = 0;
  let reelsWithViewData = 0;
  let reelsWithoutViewData = 0;

  let deltaSum = 0;
  let hasAnyDeltaData = false;
  const perReelDelta = new Map<string, number | null>();

  for (const mediaItem of reels) {
    if (!isTrackableFeedMedia(mediaItem)) continue;
    const kind = classifyContentKind(mediaItem);
    const postedMs = new Date(mediaItem.posted_at).getTime();
    const itemSnaps = snapshotsByMedia.get(mediaItem.id) ?? [];
    const snapsWithViews = itemSnaps.filter((s) => s.views !== null);

    const postedInCycle = postedMs >= startMs && postedMs < endMs;

    // Monthly views algorithm:
    // Every Reel, Carousel, and Post published during this month/cycle [startUtc, endUtc)
    // contributes its latest live view count while preserving exact 3-way per-format breakdown.
    // Empty/missing API metrics remain NULL (never coerced to 0).
    if (postedInCycle) {
      if (kind === "reel") reelsPublishedInCycle++;
      else if (kind === "carousel") carouselsPublishedInCycle++;
      else postsPublishedInCycle++;

      const latestAny =
        snapsWithViews.length > 0
          ? snapsWithViews[snapsWithViews.length - 1]
          : null;
      if (latestAny && latestAny.views !== null) {
        headlineSum += latestAny.views;
        hasAnyHeadlineData = true;
        reelsWithViewData++;
        if (kind === "reel") {
          reelOnlyViewsSum += latestAny.views;
          hasReelOnlyViews = true;
          reelOnlyWithViewsCount++;
        } else if (kind === "carousel") {
          carouselViewsSum += latestAny.views;
          hasCarouselViews = true;
          carouselWithViewsCount++;
          feedPostViewsSum += latestAny.views;
          hasFeedPostViews = true;
        } else {
          singlePostViewsSum += latestAny.views;
          hasSinglePostViews = true;
          singlePostWithViewsCount++;
          feedPostViewsSum += latestAny.views;
          hasFeedPostViews = true;
        }
      } else {
        reelsWithoutViewData++;
      }
    }

    // (b) Snapshot delta gained during cycle (includes older Reels/Carousels/Posts!)
    const inCycleSnaps = snapsWithViews.filter((s) => {
      const t = new Date(s.captured_at).getTime();
      return t >= startMs && t < endMs;
    });

    if (inCycleSnaps.length === 0) {
      perReelDelta.set(mediaItem.id, null);
      continue;
    }

    const latestInCycle = inCycleSnaps[inCycleSnaps.length - 1];
    if (latestInCycle.views === null) {
      perReelDelta.set(mediaItem.id, null);
      continue;
    }

    if (postedInCycle) {
      const gain = Math.max(0, latestInCycle.views);
      deltaSum += gain;
      hasAnyDeltaData = true;
      perReelDelta.set(mediaItem.id, gain);
    } else if (postedMs < startMs) {
      const preCycleSnaps = snapsWithViews.filter(
        (s) => new Date(s.captured_at).getTime() < startMs
      );
      const baseline =
        preCycleSnaps.length > 0
          ? preCycleSnaps[preCycleSnaps.length - 1]
          : inCycleSnaps.length >= 2
            ? inCycleSnaps[0]
            : null;
      if (baseline && baseline.views !== null) {
        const gain = Math.max(0, latestInCycle.views - baseline.views);
        deltaSum += gain;
        hasAnyDeltaData = true;
        perReelDelta.set(mediaItem.id, gain);
      } else {
        perReelDelta.set(mediaItem.id, null);
      }
    } else {
      perReelDelta.set(mediaItem.id, null);
    }
  }

  const cycleReelViews = hasAnyHeadlineData ? headlineSum : null;
  const avgViewsPerReel =
    cycleReelViews !== null && reelsWithViewData > 0
      ? Math.round(cycleReelViews / reelsWithViewData)
      : null;
  const avgViewsPerReelOnly =
    hasReelOnlyViews && reelOnlyWithViewsCount > 0
      ? Math.round(reelOnlyViewsSum / reelOnlyWithViewsCount)
      : null;
  const avgViewsPerCarousel =
    hasCarouselViews && carouselWithViewsCount > 0
      ? Math.round(carouselViewsSum / carouselWithViewsCount)
      : null;
  const avgViewsPerSinglePost =
    hasSinglePostViews && singlePostWithViewsCount > 0
      ? Math.round(singlePostViewsSum / singlePostWithViewsCount)
      : null;

  return {
    cycleReelViews,
    cycleReelOnlyViews: hasReelOnlyViews ? reelOnlyViewsSum : null,
    cycleCarouselViews: hasCarouselViews ? carouselViewsSum : null,
    cycleSinglePostViews: hasSinglePostViews ? singlePostViewsSum : null,
    cycleFeedPostViews: hasFeedPostViews ? feedPostViewsSum : null,
    cycleViewsGained: hasAnyDeltaData ? deltaSum : null,
    reelsPublishedInCycle,
    carouselsPublishedInCycle,
    postsPublishedInCycle,
    feedPostsPublishedInCycle: carouselsPublishedInCycle + postsPublishedInCycle,
    avgViewsPerReel,
    avgViewsPerReelOnly,
    avgViewsPerCarousel,
    avgViewsPerSinglePost,
    reelsWithViewData,
    reelsWithoutViewData,
    perReelDelta,
  };
}

/**
 * Computes full cycle summary metrics for a single page, including optional target
 * progress and pace-based projection (only populated when monthly_views_target is set).
 */
export function computePageCycleMetrics(params: {
  page: PageSafe;
  defaultStoryMin: number;
  defaultReelMin: number;
  defaultPostMin?: number;
  dailyRecords: DailyRecord[];
  reels: MediaItem[];
  snapshots: MediaSnapshot[];
  cycle: MonthlyCycleWindow;
}): PageCycleMetrics {
  const {
    page,
    defaultStoryMin,
    defaultReelMin,
    defaultPostMin = 0,
    dailyRecords,
    reels,
    snapshots,
    cycle,
  } = params;

  const cycleRecords = dailyRecords.filter(
    (r) =>
      r.page_id === page.id &&
      r.date >= cycle.startDateKey &&
      r.date <= cycle.endDateKey
  );
  const compliance = summarizeCompliance(cycleRecords);

  const pageMedia = reels.filter(
    (m) => m.page_id === page.id && isTrackableFeedMedia(m)
  );
  const pageMediaIds = new Set(pageMedia.map((r) => r.id));
  const pageSnapshots = snapshots.filter((s) => pageMediaIds.has(s.media_id));

  const viewsData = computeMonthlyReelViews({
    reels: pageMedia,
    snapshots: pageSnapshots,
    cycle,
  });

  let targetProgressPct: number | null = null;
  let projectedCycleViews: number | null = null;

  if (page.monthly_views_target && page.monthly_views_target > 0) {
    const currentViews = viewsData.cycleReelViews ?? 0;
    targetProgressPct = Math.round(
      (currentViews / page.monthly_views_target) * 1000
    ) / 10;
    if (cycle.elapsedDays > 0 && viewsData.cycleReelViews !== null) {
      projectedCycleViews = Math.round(
        (viewsData.cycleReelViews / cycle.elapsedDays) * cycle.totalDays
      );
    }
  }

  return {
    pageId: page.id,
    cityName: page.city_name,
    ownerLabel: page.owner_label,
    username: page.username,
    status: page.status,
    storyMin: page.story_min ?? defaultStoryMin,
    reelMin: page.reel_min ?? defaultReelMin,
    postMin: page.post_min ?? defaultPostMin,
    ...compliance,
    totalReels: Math.max(compliance.totalReels, viewsData.reelsPublishedInCycle),
    cycleReelViews: viewsData.cycleReelViews,
    cycleReelOnlyViews: viewsData.cycleReelOnlyViews,
    cycleCarouselViews: viewsData.cycleCarouselViews,
    cycleSinglePostViews: viewsData.cycleSinglePostViews,
    cycleFeedPostViews: viewsData.cycleFeedPostViews,
    cycleViewsGained: viewsData.cycleViewsGained,
    reelsPublishedInCycle: viewsData.reelsPublishedInCycle,
    carouselsPublishedInCycle: viewsData.carouselsPublishedInCycle,
    postsPublishedInCycle: viewsData.postsPublishedInCycle,
    feedPostsPublishedInCycle: viewsData.feedPostsPublishedInCycle,
    avgViewsPerReel: viewsData.avgViewsPerReel,
    avgViewsPerReelOnly: viewsData.avgViewsPerReelOnly,
    avgViewsPerCarousel: viewsData.avgViewsPerCarousel,
    avgViewsPerSinglePost: viewsData.avgViewsPerSinglePost,
    reelsWithViewData: viewsData.reelsWithViewData,
    reelsWithoutViewData: viewsData.reelsWithoutViewData,
    monthlyViewsTarget: page.monthly_views_target,
    targetProgressPct,
    projectedCycleViews,
  };
}

export interface CumulativeMonthlyPoint {
  date: string;
  label: string;
  cumulativeViews: number;
  cumulativeReels: number;
}

/**
 * Builds a mathematically sound cumulative monthly views progression across
 * `[cycle.startDateKey, min(todayKey, cycle.endDateKey)]`:
 * On each day `d`, sums the best-known views up to day `d` for all reels published
 * from the start of the month through day `d` (monotonically reflecting how reels
 * published on Day 1, Day 2, ... accumulate views through Day 30).
 */
export function buildCumulativeMonthlyViewsSeries(params: {
  reels: MediaItem[];
  snapshots: MediaSnapshot[];
  cycle: MonthlyCycleWindow;
  dateKeys: string[];
  timeZone: string;
}): CumulativeMonthlyPoint[] {
  const { reels, snapshots, cycle, dateKeys, timeZone } = params;
  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  const cycleReels = reels
    .filter((r) => {
      if (!isTrackableFeedMedia(r)) return false;
      const t = new Date(r.posted_at).getTime();
      return t >= startMs && t < endMs;
    })
    .map((r) => ({
      id: r.id,
      postedDateKey: toDateKeyInTimezone(new Date(r.posted_at), timeZone),
    }));

  const snapsByMedia = new Map<
    string,
    Array<{ dateKey: string; views: number }>
  >();
  for (const s of snapshots) {
    if (s.views === null) continue;
    const arr = snapsByMedia.get(s.media_id) ?? [];
    arr.push({
      dateKey: toDateKeyInTimezone(new Date(s.captured_at), timeZone),
      views: s.views,
    });
    snapsByMedia.set(s.media_id, arr);
  }
  for (const arr of snapsByMedia.values()) {
    arr.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  return dateKeys.map((dk) => {
    let cumulativeViews = 0;
    let cumulativeReels = 0;

    for (const r of cycleReels) {
      if (r.postedDateKey > dk) continue;
      cumulativeReels++;
      const sList = snapsByMedia.get(r.id);
      if (!sList || sList.length === 0) continue;
      // Latest snapshot taken on or before `dk` (or earliest snapshot if captured right after `dk`)
      let chosen: number | null = null;
      for (const s of sList) {
        if (s.dateKey <= dk) chosen = s.views;
        else break;
      }
      if (chosen === null && r.postedDateKey <= dk) {
        chosen = sList[0].views;
      }
      if (chosen !== null) {
        cumulativeViews += chosen;
      }
    }

    return {
      date: dk,
      label: dk.slice(5),
      cumulativeViews,
      cumulativeReels,
    };
  });
}

export function buildReelsWithMetrics(params: {
  pages: PageSafe[];
  reels: MediaItem[];
  snapshots: MediaSnapshot[];
  cycle: MonthlyCycleWindow;
}): ReelWithLatestMetrics[] {
  const { pages, reels, snapshots, cycle } = params;
  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const latestMap = buildLatestSnapshotMap(snapshots);
  const { perReelDelta } = computeMonthlyReelViews({ reels, snapshots, cycle });

  return reels
    .filter((m) => isTrackableFeedMedia(m))
    .map((m) => {
      const page = pageMap.get(m.page_id);
      const snap = latestMap.get(m.id);
      return {
        id: m.id,
        page_id: m.page_id,
        city_name: page?.city_name ?? "Unknown",
        username: page?.username ?? null,
        media_product_type: m.media_product_type,
        media_type: m.media_type ?? null,
        content_kind: classifyContentKind(m),
        posted_at: m.posted_at,
        permalink: m.permalink,
        caption: m.caption,
        views: snap ? snap.views : null,
        reach: snap ? snap.reach : null,
        likes: snap ? snap.likes : null,
        comments: snap ? snap.comments : null,
        shares: snap ? snap.shares : null,
        saved: snap ? snap.saved : null,
        last_snapshot_at: snap ? snap.captured_at : null,
        views_gained_in_cycle: perReelDelta.get(m.id) ?? null,
      };
    })
    .sort(
      (a, b) =>
        new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime()
    );
}

/**
 * Indexes all uploaded Reels, Carousels, and Photo Posts by `${page_id}:${dateKey}`
 * (and by media `id`) sorted chronologically so each day's full-label links appear in upload order.
 */
export function buildDayReelsLookup(params: {
  reels: MediaItem[];
  snapshots: MediaSnapshot[];
  timeZone: string;
}): DayReelsLookup {
  const { reels, snapshots, timeZone } = params;
  const latestMap = buildLatestSnapshotMap(snapshots);
  const byPageDate = new Map<string, DayReelLink[]>();
  const postsByPageDate = new Map<string, DayReelLink[]>();
  const allByPageDate = new Map<string, DayReelLink[]>();
  const byId = new Map<string, DayReelLink>();

  for (const m of reels) {
    if (!isTrackableFeedMedia(m)) continue;
    const kind = classifyContentKind(m);
    const snap = latestMap.get(m.id);
    const item: DayReelLink = {
      id: m.id,
      permalink: m.permalink,
      posted_at: m.posted_at,
      caption: m.caption,
      views: snap ? snap.views : null,
      content_kind: kind,
      media_type: m.media_type ?? null,
    };
    byId.set(m.id, item);

    const dateKey = toDateKeyInTimezone(new Date(m.posted_at), timeZone);
    const key = `${m.page_id}:${dateKey}`;

    const allList = allByPageDate.get(key) ?? [];
    allList.push(item);
    allByPageDate.set(key, allList);

    if (kind === "reel") {
      const list = byPageDate.get(key) ?? [];
      list.push(item);
      byPageDate.set(key, list);
    } else {
      const pList = postsByPageDate.get(key) ?? [];
      pList.push(item);
      postsByPageDate.set(key, pList);
    }
  }

  const sortChrono = (list: DayReelLink[]) =>
    list.sort(
      (a, b) =>
        new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()
    );
  for (const list of byPageDate.values()) sortChrono(list);
  for (const list of postsByPageDate.values()) sortChrono(list);
  for (const list of allByPageDate.values()) sortChrono(list);

  return { byPageDate, byId, postsByPageDate, allByPageDate };
}

export function getReelsForPageDate(
  lookup: DayReelsLookup,
  pageId: string,
  dateKey: string,
  recordReelIds?: string[] | null
): DayReelLink[] {
  if (recordReelIds && recordReelIds.length > 0) {
    const resolved = recordReelIds
      .map((id) => lookup.byId.get(id))
      .filter((x): x is DayReelLink => Boolean(x));
    if (resolved.length > 0) {
      return resolved.sort(
        (a, b) =>
          new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()
      );
    }
  }
  return lookup.byPageDate.get(`${pageId}:${dateKey}`) ?? [];
}

export function getPostsForPageDate(
  lookup: DayReelsLookup,
  pageId: string,
  dateKey: string
): DayReelLink[] {
  return lookup.postsByPageDate.get(`${pageId}:${dateKey}`) ?? [];
}

export function getAllMediaForPageDate(
  lookup: DayReelsLookup,
  pageId: string,
  dateKey: string,
  recordReelIds?: string[] | null
): DayReelLink[] {
  const reels = getReelsForPageDate(lookup, pageId, dateKey, recordReelIds);
  const posts = getPostsForPageDate(lookup, pageId, dateKey);
  return [...reels, ...posts].sort(
    (a, b) => new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()
  );
}
