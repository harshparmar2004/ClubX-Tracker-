import type {
  DailyRecord,
  DailyStatus,
  MediaItem,
  MediaSnapshot,
  PageSafe,
  Story,
} from "@/lib/db/types";
import { buildLatestSnapshotMap } from "./analytics";
import { classifyContentKind, isTrackableFeedMedia } from "./media";
import { computeDailyStatus } from "./status";
import {
  getDayComplianceWindowUtc,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "./timezone";

export interface ResolvedDailyRecord extends DailyRecord {
  posts_count: number;
  carousels_count: number;
  single_posts_count: number;
  is_synthesized?: boolean;
}

/**
 * Reconciles persisted `daily_records` with actual captured `stories`, `media`, and `snapshots`
 * across a date window `[startDateKey, endDateKey]` (exclusive of future dates; optionally including today).
 *
 * Guarantees consistent execution across Daily Tracker, Weekly Tracking, History, Overview,
 * Monthly Views, and Company Live Board:
 * 1. Real posted stories/reels/posts are NEVER hidden behind `0 Reels / incomplete`.
 *    If at least 1 story, reel, or post was observed in a closed day's window, status is
 *    `complete` (if targets met) or `partial` (yellow), with exact counts and real `%`.
 * 2. Zero-post closed days AFTER a connected active page's onboarding date (`created_at`)
 *    evaluate as `missed` (red, `0%`) rather than blank grey `incomplete` — unless a real
 *    account/token error occurred.
 * 3. Zero-post days BEFORE the page was onboarded (`dateKey < createdDateKey`) stay untracked
 *    so new pages are never falsely penalized for dates before they joined ClubX Tracker.
 */
export function resolveEffectiveDailyRecords(params: {
  pages: PageSafe[];
  dailyRecords: DailyRecord[];
  stories: Story[];
  media: MediaItem[];
  snapshots: MediaSnapshot[];
  startDateKey: string;
  endDateKey: string;
  todayKey: string;
  timeZone: string;
  dailyCutoffHour: number;
  hardDeadlineTime?: string | null;
  defaultStoryMin: number;
  defaultReelMin: number;
  defaultPostMin?: number;
  includeToday?: boolean;
  cutoffPassedToday?: boolean;
}): {
  records: ResolvedDailyRecord[];
  byPageDate: Map<string, ResolvedDailyRecord>;
} {
  const {
    pages,
    dailyRecords,
    stories,
    media,
    snapshots,
    startDateKey,
    endDateKey,
    todayKey,
    timeZone,
    dailyCutoffHour,
    hardDeadlineTime,
    defaultStoryMin,
    defaultReelMin,
    defaultPostMin = 0,
    includeToday = false,
    cutoffPassedToday = false,
  } = params;

  const effectiveEnd =
    endDateKey > todayKey ? todayKey : endDateKey;
  if (startDateKey > effectiveEnd) {
    return { records: [], byPageDate: new Map() };
  }

  const allDates = listDateKeysBetween(startDateKey, effectiveEnd).filter(
    (dk) => (includeToday ? dk <= todayKey : dk < todayKey)
  );
  if (allDates.length === 0 || pages.length === 0) {
    return { records: [], byPageDate: new Map() };
  }

  // Pre-compute compliance window bounds for every dateKey once
  const windowByDate = new Map<
    string,
    { startMs: number; cutoffMs: number; fullEndMs: number }
  >();
  for (const dk of allDates) {
    const w = getDayComplianceWindowUtc(
      dk,
      timeZone,
      dailyCutoffHour,
      hardDeadlineTime
    );
    windowByDate.set(dk, {
      startMs: w.start.getTime(),
      cutoffMs: w.cutoff.getTime(),
      fullEndMs: w.fullDayEnd.getTime(),
    });
  }

  const latestSnapMap = buildLatestSnapshotMap(snapshots);

  // Index persisted daily_records by page:date
  const existingMap = new Map<string, DailyRecord>();
  for (const rec of dailyRecords) {
    existingMap.set(`${rec.page_id}:${rec.date}`, rec);
  }

  // Group stories by page:date within the compliance window
  const storiesByPageDate = new Map<string, Story[]>();
  for (const st of stories) {
    const t = new Date(st.posted_at).getTime();
    const dk = toDateKeyInTimezone(st.posted_at, timeZone);
    const win = windowByDate.get(dk);
    if (!win) continue;
    if (t >= win.startMs && t < win.cutoffMs) {
      const key = `${st.page_id}:${dk}`;
      const list = storiesByPageDate.get(key) ?? [];
      list.push(st);
      storiesByPageDate.set(key, list);
    }
  }

  // Group trackable feed media (Reels, Carousels, Photo Posts) by page:date within the compliance window
  const reelsByPageDate = new Map<string, MediaItem[]>();
  const carouselsByPageDate = new Map<string, MediaItem[]>();
  const singlePostsByPageDate = new Map<string, MediaItem[]>();
  for (const m of media) {
    if (!isTrackableFeedMedia(m)) continue;
    const t = new Date(m.posted_at).getTime();
    const dk = toDateKeyInTimezone(m.posted_at, timeZone);
    const win = windowByDate.get(dk);
    if (!win) continue;
    if (t >= win.startMs && t < win.cutoffMs) {
      const key = `${m.page_id}:${dk}`;
      const kind = classifyContentKind(m);
      if (kind === "reel") {
        const list = reelsByPageDate.get(key) ?? [];
        list.push(m);
        reelsByPageDate.set(key, list);
      } else if (kind === "carousel") {
        const list = carouselsByPageDate.get(key) ?? [];
        list.push(m);
        carouselsByPageDate.set(key, list);
      } else {
        const list = singlePostsByPageDate.get(key) ?? [];
        list.push(m);
        singlePostsByPageDate.set(key, list);
      }
    }
  }

  // Track each page's true Day 1: earliest posted_at across ALL its synced media & stories
  const firstActivityDateByPage = new Map<string, string>();
  const registerFirstDate = (pageId: string, postedAt: string) => {
    const dk = toDateKeyInTimezone(postedAt, timeZone);
    const prev = firstActivityDateByPage.get(pageId);
    if (!prev || dk < prev) {
      firstActivityDateByPage.set(pageId, dk);
    }
  };
  for (const m of media) {
    if (!isTrackableFeedMedia(m)) continue;
    registerFirstDate(m.page_id, m.posted_at);
  }
  for (const st of stories) {
    registerFirstDate(st.page_id, st.posted_at);
  }

  const records: ResolvedDailyRecord[] = [];
  const byPageDate = new Map<string, ResolvedDailyRecord>();

  for (const page of pages) {
    const createdDateKey = page.created_at
      ? toDateKeyInTimezone(page.created_at, timeZone)
      : todayKey;
    const firstActivityKey = firstActivityDateByPage.get(page.id);
    // Start tracking from the earliest of the page's very first Instagram post or onboarding date
    const trackingStartDateKey =
      firstActivityKey && firstActivityKey < createdDateKey
        ? firstActivityKey
        : createdDateKey;
    const effectiveStoryMin = page.story_min ?? defaultStoryMin;
    const effectiveReelMin = page.reel_min ?? defaultReelMin;
    const effectivePostMin = page.post_min ?? defaultPostMin;

    for (const dk of allDates) {
      const key = `${page.id}:${dk}`;
      const isToday = dk === todayKey;
      const existing = existingMap.get(key);
      const actualStories = storiesByPageDate.get(key) ?? [];
      const actualReels = reelsByPageDate.get(key) ?? [];
      const actualCarousels = carouselsByPageDate.get(key) ?? [];
      const actualSinglePosts = singlePostsByPageDate.get(key) ?? [];
      const actualFeedPostsCount =
        actualCarousels.length + actualSinglePosts.length;

      // Merge persisted + actual observed IDs and counts so real posts are never dropped
      const storyIdSet = new Set<string>([
        ...(existing?.story_ids ?? []),
        ...actualStories.map((s) => s.id),
      ]);
      const reelIdSet = new Set<string>([
        ...(existing?.reel_ids ?? []),
        ...actualReels.map((r) => r.id),
      ]);

      const storiesCount = Math.max(
        existing?.stories_count ?? 0,
        actualStories.length
      );
      const reelsCount = Math.max(
        existing?.reels_count ?? 0,
        actualReels.length
      );
      const storyMin = existing?.story_min ?? effectiveStoryMin;
      const reelMin = existing?.reel_min ?? effectiveReelMin;

      const hasAnyActivity =
        storiesCount > 0 || reelsCount > 0 || actualFeedPostsCount > 0;

      // Compute views sum if we have media snapshots
      let viewsSum = 0;
      let hasViewData = false;
      for (const m of [...actualReels, ...actualCarousels, ...actualSinglePosts]) {
        const snap = latestSnapMap.get(m.id);
        if (snap && snap.views !== null) {
          viewsSum += snap.views;
          hasViewData = true;
        }
      }
      const reelViewsThatDay =
        existing?.reel_views_that_day ?? (hasViewData ? viewsSum : null);

      let resolvedStatus: DailyStatus | null = null;

      if (isToday) {
        const isErrored = !page.is_connected || page.status === "error";
        if (hasAnyActivity || cutoffPassedToday || existing || isErrored || page.is_connected) {
          resolvedStatus = computeDailyStatus({
            storiesCount,
            reelsCount,
            postsCount: actualFeedPostsCount,
            storyMin,
            reelMin,
            postMin: effectivePostMin,
            isSyncUnreliable: isErrored,
          });
        }
      } else {
        // Past closed day
        if (hasAnyActivity) {
          // Real posted content is confirmed -> Complete (green) or Partial (yellow), NEVER blank grey incomplete!
          resolvedStatus = computeDailyStatus({
            storiesCount,
            reelsCount,
            postsCount: actualFeedPostsCount,
            storyMin,
            reelMin,
            postMin: effectivePostMin,
            isSyncUnreliable: false,
          });
        } else if (existing) {
          // Respect explicit persisted status when 0 items were posted
          // (e.g. an explicitly logged `incomplete` day due to a real token/API outage stays non-penalizing)
          resolvedStatus = existing.status;
        } else if (
          dk >= trackingStartDateKey &&
          page.is_connected &&
          page.status === "active"
        ) {
          // Active connected page posted 0 stories, 0 reels, 0 posts on a closed day from Day 1 onward -> Missed (red, 0%)
          resolvedStatus = "missed";
        } else {
          // Before the page's first post & onboarding (or paused/disconnected with 0 activity) -> untracked (skip record)
          resolvedStatus = null;
        }
      }

      if (!resolvedStatus) continue;

      const resolved: ResolvedDailyRecord = {
        id: existing?.id ?? `resolved:${page.id}:${dk}`,
        page_id: page.id,
        date: dk,
        stories_count: storiesCount,
        reels_count: reelsCount,
        story_min: storyMin,
        reel_min: reelMin,
        reel_views_that_day: reelViewsThatDay,
        status: resolvedStatus,
        story_ids: Array.from(storyIdSet),
        reel_ids: Array.from(reelIdSet),
        locked_at: existing?.locked_at ?? null,
        created_at: existing?.created_at ?? page.created_at,
        updated_at: existing?.updated_at ?? page.updated_at,
        posts_count: actualFeedPostsCount,
        carousels_count: actualCarousels.length,
        single_posts_count: actualSinglePosts.length,
        is_synthesized: !existing,
      };

      records.push(resolved);
      byPageDate.set(key, resolved);
    }
  }

  return { records, byPageDate };
}
