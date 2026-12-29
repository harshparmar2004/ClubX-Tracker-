import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  getAppConfigPublic,
  getPageWithDecryptedToken,
  insertMediaSnapshot,
  insertSyncLog,
  saveDailyRecord,
  upsertMediaItems,
  upsertStories,
  type AccessContext,
} from "@/lib/db/repository";
import type { DailyRecord } from "@/lib/db/types";
import {
  fetchLiveStories,
  fetchRecentMedia,
  fetchReelInsights,
} from "@/lib/instagram/client";
import { isTrackableFeedMedia } from "@/lib/metrics/media";
import { getDayWindowUtc } from "@/lib/metrics/timezone";
import { computeDayForPage } from "./close-day";

/**
 * Admin Backfill Job:
 * Re-runs a past day for a specific page while Instagram still returns media/insights
 * (and live stories if within 24 hours). Overwrites the locked daily_record cleanly
 * using `allowBackfill: true`.
 */
export async function runAdminBackfill(
  adminCtx: AccessContext,
  params: { pageId: string; dateKey: string }
): Promise<{
  record: DailyRecord;
  itemsFetched: number;
  note: string;
}> {
  if (adminCtx.role !== "admin" && adminCtx.role !== "system") {
    throw new Error("Forbidden: only admins can run backfill.");
  }

  const startedAt = new Date().toISOString();
  const config = await getAppConfigPublic(adminCtx);
  const pageData = await getPageWithDecryptedToken(adminCtx, params.pageId);
  if (!pageData) {
    throw new Error("Page not found.");
  }

  const { page, accessToken } = pageData;
  const { start, end } = getDayWindowUtc(params.dateKey, config.timezone);

  let itemsFetched = 0;
  let note = "Recalculated daily record from stored & live API data.";

  if (accessToken && !(isDemoModeEnabled() && accessToken.startsWith("demo_ig_token_"))) {
    // Attempt live API pull for that window (supports both Unified Login SUAT and IG Login)
    const stories = await fetchLiveStories(
      accessToken,
      5,
      page.ig_user_id ?? undefined
    );
    const storiesInDay = stories.filter((s) => {
      const t = new Date(s.timestamp).getTime();
      return t >= start.getTime() && t < end.getTime();
    });
    await upsertStories(
      adminCtx,
      storiesInDay.map((s) => ({
        id: s.id,
        page_id: page.id,
        posted_at: s.timestamp,
        permalink: s.permalink,
      }))
    );

    const media = await fetchRecentMedia(accessToken, {
      sinceIso: start.toISOString(),
      maxPages: 8,
      igUserId: page.ig_user_id ?? undefined,
    });
    const mediaInDay = media.filter((m) => {
      const t = new Date(m.timestamp).getTime();
      return t >= start.getTime() && t < end.getTime();
    });
    await upsertMediaItems(
      adminCtx,
      mediaInDay.map((m) => ({
        id: m.id,
        page_id: page.id,
        media_product_type: m.media_product_type,
        media_type: m.media_type ?? null,
        posted_at: m.timestamp,
        permalink: m.permalink,
        caption: m.caption,
      }))
    );

    for (const item of mediaInDay) {
      if (!isTrackableFeedMedia(item)) continue;
      try {
        const insights = await fetchReelInsights(item.id, accessToken);
        await insertMediaSnapshot(adminCtx, {
          media_id: item.id,
          views: insights.views,
          reach: insights.reach,
          likes: insights.likes,
          comments: insights.comments,
          shares: insights.shares,
          saved: insights.saved,
        });
      } catch {
        // Non-fatal: retain existing snapshots if insights unavailable
      }
    }

    itemsFetched = storiesInDay.length + mediaInDay.length;
    note = `Fetched ${storiesInDay.length} stories and ${mediaInDay.length} media items from Instagram API for ${params.dateKey} (note: stories older than 24h rely on previously archived captures).`;
  } else if (isDemoModeEnabled()) {
    note = `Demo Mode backfill recalculated ${page.city_name} for ${params.dateKey} from captured stories, reels, and snapshots.`;
  }

  await insertSyncLog(adminCtx, {
    page_id: page.id,
    job: `backfill:${params.dateKey}`,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    ok: true,
    items_fetched: itemsFetched,
    error: null,
  });

  const computed = await computeDayForPage({
    page,
    dateKey: params.dateKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    graceHours: config.day_grace_hours,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });

  // Backfill explicitly overrides a locked record via allowBackfill: true
  const record = await saveDailyRecord(
    adminCtx,
    {
      page_id: page.id,
      date: params.dateKey,
      stories_count: computed.storiesCount,
      reels_count: computed.reelsCount,
      story_min: computed.storyMin,
      reel_min: computed.reelMin,
      reel_views_that_day: computed.reelViewsThatDay,
      status: computed.status,
      story_ids: computed.storyIds,
      reel_ids: computed.reelIds,
      locked_at: new Date().toISOString(),
    },
    { allowBackfill: true }
  );

  return { record, itemsFetched, note };
}
