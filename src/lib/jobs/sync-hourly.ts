import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  getAppConfigPublic,
  getPageWithDecryptedToken,
  insertFollowerSnapshot,
  insertMediaSnapshot,
  insertSyncLog,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listPagesSafe,
  raiseAlertIfEnabled,
  saveDailyRecord,
  updatePageFields,
  upsertMediaItems,
  upsertStories,
  type AccessContext,
} from "@/lib/db/repository";
import {
  fetchAndValidateAccount,
  fetchLiveStories,
  fetchRecentMedia,
  fetchReelInsights,
} from "@/lib/instagram/client";
import { InstagramApiError } from "@/lib/instagram/types";
import {
  addDaysToDateKey,
  isDayPastGraceWindow,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";
import { computeDayForPage } from "./close-day";
import {
  computeSnapshotBucket,
  selectReelsForSnapshotSync,
} from "./sync-scheduler";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };
const PAGE_SYNC_CONCURRENCY = 8;
const REEL_INSIGHT_CONCURRENCY = 4;

export type SyncMode = "daily_live" | "full";

export interface PageSyncResult {
  pageId: string;
  cityName: string;
  ok: boolean;
  storiesSeen: number;
  storiesNew: number;
  mediaFetched: number;
  reelsSnapshotted: number;
  tieredCounts?: {
    hot_0_7d: number;
    active_8_30d: number;
    archive_31d_plus: number;
    deferredArchive: number;
  };
  error: string | null;
}

/**
 * Syncs a single Instagram page:
 * 1. Fetches live stories (/me/stories) and saves any unseen stories permanently so counts survive 24h expiry.
 * 2. Fetches recent media (/me/media) and upserts items (reels have media_product_type = 'REELS').
 * 3. Snapshots reel insights:
 *    - Hourly for reels posted within the last 30 days
 *    - Daily (at most once per 24h) for older reels (> 30 days)
 * 4. Stores NULL (never 0) when Meta returns an empty dataset for a metric.
 * 5. Writes sync_logs and raises sync_failed alert on failure. Never throws out to caller in batch runs.
 */
export async function syncSinglePage(
  pageId: string,
  options?: {
    jobName?: string;
    forceAllSnapshots?: boolean;
    fullHistory?: boolean;
    mode?: SyncMode;
  }
): Promise<PageSyncResult> {
  const startedAt = new Date().toISOString();
  const mode: SyncMode = options?.mode ?? "full";
  const isDailyLive = mode === "daily_live" && !options?.forceAllSnapshots;
  const jobName =
    options?.jobName ?? (isDailyLive ? "sync-manual-live" : "sync-hourly");

  const record = await getPageWithDecryptedToken(SYSTEM_CTX, pageId);
  if (!record) {
    return {
      pageId,
      cityName: "Unknown",
      ok: false,
      storiesSeen: 0,
      storiesNew: 0,
      mediaFetched: 0,
      reelsSnapshotted: 0,
      error: "Page not found",
    };
  }

  const { page, accessToken } = record;
  if (!accessToken) {
    const errMsg = "Account has no connected access token.";
    await insertSyncLog(SYSTEM_CTX, {
      page_id: page.id,
      job: jobName,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      ok: false,
      items_fetched: 0,
      error: errMsg,
    });
    return {
      pageId: page.id,
      cityName: page.city_name,
      ok: false,
      storiesSeen: 0,
      storiesNew: 0,
      mediaFetched: 0,
      reelsSnapshotted: 0,
      error: errMsg,
    };
  }

  // Safe simulation for synthetic demo tokens when USE_DEMO_DATA=true
  if (isDemoModeEnabled() && accessToken.startsWith("demo_ig_token_")) {
    return simulateDemoPageSync(page.id, page.city_name, accessToken, jobName, startedAt);
  }

  try {
    // 0. Capture live follower snapshot (at most once every 6h across both daily_live & full syncs)
    //    so Followers Gained and Total Followers stay continuously accurate with minimal API cost (1 call/6h/page)
    try {
      const existingFollowerSnaps = await listFollowerSnapshots(SYSTEM_CTX, {
        pageId: page.id,
      });
      const lastFollowerSnap =
        existingFollowerSnaps[existingFollowerSnaps.length - 1];
      const sixHoursMs = 6 * 3_600_000;
      const shouldSnapFollowers =
        options?.forceAllSnapshots ||
        !lastFollowerSnap ||
        Date.now() - new Date(lastFollowerSnap.captured_at).getTime() >=
          sixHoursMs;
      if (shouldSnapFollowers) {
        const me = await fetchAndValidateAccount(accessToken, {
          preferredIgUserId: page.ig_user_id ?? undefined,
        });
        if (me.followers_count !== null) {
          await insertFollowerSnapshot(SYSTEM_CTX, {
            page_id: page.id,
            followers_count: me.followers_count,
          });
        }
      }
    } catch {
      // Non-fatal: continue syncing stories, media, and reel insights
    }

    // 1 & 2. Fetch live stories + media in parallel to cut per-page latency in half
    //    When fullHistory or forceAllSnapshots is set (e.g. initial account onboarding),
    //    pull complete media history all the way back to the page's very first post (sinceIso: undefined).
    const isFullHistory = Boolean(options?.fullHistory || options?.forceAllSnapshots);
    const lookbackDays = isDailyLive ? 14 : 45;
    const mediaMaxPages = isFullHistory
      ? 30
      : isDailyLive
        ? 2
        : 5;
    const sinceIso = isFullHistory
      ? undefined
      : new Date(Date.now() - lookbackDays * 86_400_000).toISOString();

    const [liveStories, recentMedia] = await Promise.all([
      fetchLiveStories(accessToken, 5, page.ig_user_id ?? undefined),
      fetchRecentMedia(accessToken, {
        sinceIso,
        maxPages: mediaMaxPages,
        igUserId: page.ig_user_id ?? undefined,
      }),
    ]);

    const mediaMetaById = new Map(recentMedia.map((m) => [m.id, m]));
    const [storiesNew] = await Promise.all([
      upsertStories(
        SYSTEM_CTX,
        liveStories.map((s) => ({
          id: s.id,
          page_id: page.id,
          posted_at: s.timestamp,
          permalink: s.permalink,
        }))
      ),
      upsertMediaItems(
        SYSTEM_CTX,
        recentMedia.map((m) => ({
          id: m.id,
          page_id: page.id,
          media_product_type: m.media_product_type,
          media_type: m.media_type ?? null,
          posted_at: m.timestamp,
          permalink: m.permalink,
          caption: m.caption,
        }))
      ),
    ]);

    // 3. Tiered + bounded-parallel insights sync (Reels, Carousels & Photo Posts) with daily/monthly bucket upsert:
    //    - daily_live (HR button): refreshes 0–7d content (>=15m old) + unseen items, skips 31+d archive for speed
    //    - full (2x/day safety sync): refreshes all due tiers including stalest-first 31+d archive (max 12/run)
    const config = await getAppConfigPublic(SYSTEM_CTX);
    const allPageReels = await listMedia(SYSTEM_CTX, {
      pageId: page.id,
    });
    const existingSnapshots = await listMediaSnapshots(SYSTEM_CTX, {
      mediaIds: allPageReels.map((r) => r.id),
    });

    const latestSnapTimeByMedia = new Map<string, number>();
    for (const snap of existingSnapshots) {
      const t = new Date(snap.captured_at).getTime();
      const prev = latestSnapTimeByMedia.get(snap.media_id) ?? 0;
      if (t > prev) latestSnapTimeByMedia.set(snap.media_id, t);
    }

    const plan = selectReelsForSnapshotSync({
      reels: allPageReels,
      latestSnapTimeByMedia,
      now: new Date(),
      timeZone: config.timezone,
      forceAll: options?.forceAllSnapshots,
      maxArchivePerRun: isDailyLive ? 0 : undefined,
      hotCooldownMs: isDailyLive ? 15 * 60_000 : undefined,
    });

    let reelsSnapshotted = 0;
    let insightsPermissionWarning: string | null = null;
    let insightsPermissionDenied = false;
    let fatalAuthError: InstagramApiError | null = null;

    let cursor = 0;
    const workerCount = Math.min(REEL_INSIGHT_CONCURRENCY, plan.selected.length);
    const runInsightWorker = async () => {
      while (true) {
        if (fatalAuthError) return;
        const idx = cursor++;
        if (idx >= plan.selected.length) return;
        const item = plan.selected[idx];
        const mediaMeta = mediaMetaById.get(item.reel.id);

        if (insightsPermissionDenied) {
          if (
            mediaMeta &&
            (mediaMeta.like_count !== null || mediaMeta.comments_count !== null)
          ) {
            await insertMediaSnapshot(SYSTEM_CTX, {
              media_id: item.reel.id,
              snapshot_bucket: item.snapshotBucket,
              views: null,
              reach: null,
              likes: mediaMeta.like_count ?? null,
              comments: mediaMeta.comments_count ?? null,
              shares: null,
              saved: null,
            });
          }
          continue;
        }

        try {
          const insights = await fetchReelInsights(item.reel.id, accessToken);
          await insertMediaSnapshot(SYSTEM_CTX, {
            media_id: item.reel.id,
            snapshot_bucket: item.snapshotBucket,
            views: insights.views,
            reach: insights.reach,
            likes: insights.likes ?? mediaMeta?.like_count ?? null,
            comments: insights.comments ?? mediaMeta?.comments_count ?? null,
            shares: insights.shares,
            saved: insights.saved,
          });
          reelsSnapshotted++;
        } catch (err) {
          if (err instanceof InstagramApiError) {
            if (err.code === 10) {
              insightsPermissionDenied = true;
              insightsPermissionWarning =
                "Live reels & links synced, but Reel Views/Reach/Saved require instagram_manage_insights on this token. Regenerate your token with instagram_manage_insights enabled and update it in Settings → Accounts → Edit.";
              if (
                mediaMeta &&
                (mediaMeta.like_count !== null ||
                  mediaMeta.comments_count !== null)
              ) {
                await insertMediaSnapshot(SYSTEM_CTX, {
                  media_id: item.reel.id,
                  snapshot_bucket: item.snapshotBucket,
                  views: null,
                  reach: null,
                  likes: mediaMeta.like_count ?? null,
                  comments: mediaMeta.comments_count ?? null,
                  shares: null,
                  saved: null,
                });
              }
              continue;
            }
            if (err.isAuthError) {
              fatalAuthError = err;
              return;
            }
          }
        }
      }
    };

    if (workerCount > 0) {
      await Promise.all(Array.from({ length: workerCount }, () => runInsightWorker()));
    }
    if (fatalAuthError) {
      throw fatalAuthError;
    }

    const finishedAt = new Date().toISOString();
    await updatePageFields(SYSTEM_CTX, page.id, {
      status: "active",
      last_sync_at: finishedAt,
      last_error: insightsPermissionWarning,
    });

    await insertSyncLog(SYSTEM_CTX, {
      page_id: page.id,
      job: jobName,
      started_at: startedAt,
      finished_at: finishedAt,
      ok: true,
      items_fetched: liveStories.length + recentMedia.length + reelsSnapshotted,
      error: insightsPermissionWarning,
    });

    // 4. Materialize daily_records for all closed days starting from the page's very first post date
    //    (or onboarding date if no posts yet) through yesterday — so Weekly Tracking, Daily Tracker,
    //    History Calendar, Monthly Summary, Overview, and Company Board track every page from Day 1!
    try {
      const now = new Date();
      const todayKey = toDateKeyInTimezone(now, config.timezone);
      const minLookbackKey = addDaysToDateKey(todayKey, -30);
      const createdDateKey = page.created_at
        ? toDateKeyInTimezone(page.created_at, config.timezone)
        : todayKey;

      // Determine the page's true Day 1: earliest posted_at across all synced media
      let firstPostDateKey: string | null = null;
      for (const r of allPageReels) {
        const dk = toDateKeyInTimezone(new Date(r.posted_at), config.timezone);
        if (!firstPostDateKey || dk < firstPostDateKey) {
          firstPostDateKey = dk;
        }
      }
      const trackingStartDateKey =
        firstPostDateKey && firstPostDateKey < createdDateKey
          ? firstPostDateKey
          : createdDateKey;

      // On fullHistory / initial onboarding, materialize every day since Day 1;
      // on routine syncs, keep the fast 30-day rolling window bounded by trackingStartDateKey.
      const windowStartKey = isFullHistory
        ? trackingStartDateKey
        : trackingStartDateKey > minLookbackKey
          ? trackingStartDateKey
          : minLookbackKey;

      const existingRecs = await listDailyRecords(SYSTEM_CTX, {
        pageId: page.id,
        startDate: windowStartKey,
        endDate: todayKey,
      });
      const existingByDate = new Map(existingRecs.map((r) => [r.date, r]));

      const candidateDateSet = new Set<string>();
      // Every calendar day from Day 1 (or windowStartKey) through today (if closed past grace window)
      if (windowStartKey <= todayKey) {
        for (const dk of listDateKeysBetween(windowStartKey, todayKey)) {
          if (
            isDayPastGraceWindow(
              dk,
              config.timezone,
              config.day_grace_hours,
              now,
              config.daily_cutoff_hour,
              config.manager_review_time
            )
          ) {
            candidateDateSet.add(dk);
          }
        }
      }

      const refreshedPage = {
        ...page,
        status: "active" as const,
        last_sync_at: finishedAt,
      };

      const candidateDates = Array.from(candidateDateSet).sort();
      for (const dk of candidateDates) {
        try {
          const existing = existingByDate.get(dk);
          const computed = await computeDayForPage({
            page: refreshedPage,
            dateKey: dk,
            timeZone: config.timezone,
            dailyCutoffHour: config.daily_cutoff_hour,
            hardDeadlineTime: config.manager_review_time,
            graceHours: config.day_grace_hours,
            defaultStoryMin: config.default_story_min,
            defaultReelMin: config.default_reel_min,
            defaultPostMin: config.default_post_min,
            isLiveToday: false,
          });

          const hasActivity =
            computed.storiesCount > 0 ||
            computed.reelsCount > 0 ||
            computed.postsCount > 0;
          const nextStatus = hasActivity
            ? computed.storiesCount >= computed.storyMin &&
              computed.reelsCount >= computed.reelMin &&
              (computed.postMin <= 0 || computed.postsCount >= computed.postMin)
              ? ("complete" as const)
              : ("partial" as const)
            : dk >= trackingStartDateKey
              ? ("missed" as const)
              : ("incomplete" as const);

          if (!existing) {
            if (!hasActivity && dk < trackingStartDateKey) continue;
            await saveDailyRecord(SYSTEM_CTX, {
              page_id: page.id,
              date: dk,
              stories_count: computed.storiesCount,
              reels_count: computed.reelsCount,
              story_min: computed.storyMin,
              reel_min: computed.reelMin,
              reel_views_that_day: computed.reelViewsThatDay,
              status: nextStatus,
              story_ids: computed.storyIds,
              reel_ids: computed.reelIds,
              locked_at: finishedAt,
            });
          } else {
            // Upgrade stale locked rows if real activity was missed or marked `incomplete`
            const needsUpgrade =
              (hasActivity && existing.status === "incomplete") ||
              (!hasActivity &&
                dk >= trackingStartDateKey &&
                existing.status === "incomplete") ||
              computed.storiesCount > existing.stories_count ||
              computed.reelsCount > existing.reels_count;
            if (needsUpgrade) {
              const mergedStories = Math.max(
                existing.stories_count,
                computed.storiesCount
              );
              const mergedReels = Math.max(
                existing.reels_count,
                computed.reelsCount
              );
              const mergedStatus =
                mergedStories >= existing.story_min &&
                mergedReels >= existing.reel_min
                  ? ("complete" as const)
                  : mergedStories > 0 || mergedReels > 0 || computed.postsCount > 0
                    ? ("partial" as const)
                    : nextStatus;
              await saveDailyRecord(
                SYSTEM_CTX,
                {
                  page_id: page.id,
                  date: dk,
                  stories_count: mergedStories,
                  reels_count: mergedReels,
                  story_min: existing.story_min,
                  reel_min: existing.reel_min,
                  reel_views_that_day:
                    computed.reelViewsThatDay ?? existing.reel_views_that_day,
                  status: mergedStatus,
                  story_ids: Array.from(
                    new Set([...existing.story_ids, ...computed.storyIds])
                  ),
                  reel_ids: Array.from(
                    new Set([...existing.reel_ids, ...computed.reelIds])
                  ),
                  locked_at: existing.locked_at ?? finishedAt,
                },
                { allowBackfill: true }
              );
            }
          }
        } catch {
          // Isolate per-date failures so one locked row never blocks other closed days
        }
      }
    } catch {
      // Non-fatal: hourly close-day handles ongoing days automatically
    }

    return {
      pageId: page.id,
      cityName: page.city_name,
      ok: true,
      storiesSeen: liveStories.length,
      storiesNew,
      mediaFetched: recentMedia.length,
      reelsSnapshotted,
      tieredCounts: plan.counts,
      error: insightsPermissionWarning,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : "Unknown Instagram sync error";
    const finishedAt = new Date().toISOString();
    const isAuthErr = err instanceof InstagramApiError && err.isAuthError;

    await updatePageFields(SYSTEM_CTX, page.id, {
      status: isAuthErr ? "error" : page.status,
      last_error: errMsg,
    });

    await insertSyncLog(SYSTEM_CTX, {
      page_id: page.id,
      job: jobName,
      started_at: startedAt,
      finished_at: finishedAt,
      ok: false,
      items_fetched: 0,
      error: errMsg,
    });

    await raiseAlertIfEnabled(SYSTEM_CTX, {
      page_id: page.id,
      type: isAuthErr ? "token_failed" : "sync_failed",
      message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} ${jobName} failed: ${errMsg}`,
    });

    return {
      pageId: page.id,
      cityName: page.city_name,
      ok: false,
      storiesSeen: 0,
      storiesNew: 0,
      mediaFetched: 0,
      reelsSnapshotted: 0,
      error: errMsg,
    };
  }
}

async function simulateDemoPageSync(
  pageId: string,
  cityName: string,
  accessToken: string,
  jobName: string,
  startedAt: string
): Promise<PageSyncResult> {
  const finishedAt = new Date().toISOString();
  if (accessToken.includes("launch.philly")) {
    const errMsg =
      "OAuthException (190): Error validating access token: Session has expired.";
    await updatePageFields(SYSTEM_CTX, pageId, {
      status: "error",
      last_error: errMsg,
    });
    await insertSyncLog(SYSTEM_CTX, {
      page_id: pageId,
      job: jobName,
      started_at: startedAt,
      finished_at: finishedAt,
      ok: false,
      items_fetched: 0,
      error: errMsg,
    });
    await raiseAlertIfEnabled(SYSTEM_CTX, {
      page_id: pageId,
      type: "sync_failed",
      message: `${cityName} hourly sync failed: ${errMsg}`,
    });
    return {
      pageId,
      cityName,
      ok: false,
      storiesSeen: 0,
      storiesNew: 0,
      mediaFetched: 0,
      reelsSnapshotted: 0,
      error: errMsg,
    };
  }

  // Add a fresh demo story + bump latest reel snapshot slightly so "Sync Now" visibly works
  const now = new Date();
  const newStoryId = `st_live_${pageId.slice(0, 6)}_${now.getTime()}`;
  const storiesNew = await upsertStories(SYSTEM_CTX, [
    {
      id: newStoryId,
      page_id: pageId,
      posted_at: now.toISOString(),
      permalink: `https://www.instagram.com/stories/demo/${newStoryId}/`,
    },
  ]);

  const reels = await listMedia(SYSTEM_CTX, {
    pageId,
    productType: "REELS",
  });
  let reelsSnapshotted = 0;
  if (reels[0]) {
    const config = await getAppConfigPublic(SYSTEM_CTX);
    const snaps = await listMediaSnapshots(SYSTEM_CTX, {
      mediaIds: [reels[0].id],
    });
    const latest = snaps[snaps.length - 1];
    const baseViews = latest?.views ?? 4200;
    const bump = 120 + Math.floor(Math.random() * 280);
    await insertMediaSnapshot(SYSTEM_CTX, {
      media_id: reels[0].id,
      snapshot_bucket: computeSnapshotBucket(
        reels[0].posted_at,
        now,
        config.timezone
      ),
      views: baseViews + bump,
      reach: Math.round((baseViews + bump) * 0.78),
      likes: Math.round((baseViews + bump) * 0.055),
      comments: Math.round((baseViews + bump) * 0.004),
      shares: Math.round((baseViews + bump) * 0.012),
      saved: Math.round((baseViews + bump) * 0.02),
    });
    reelsSnapshotted = 1;
  }

  await updatePageFields(SYSTEM_CTX, pageId, {
    status: "active",
    last_sync_at: finishedAt,
    last_error: null,
  });

  await insertSyncLog(SYSTEM_CTX, {
    page_id: pageId,
    job: jobName,
    started_at: startedAt,
    finished_at: finishedAt,
    ok: true,
    items_fetched: 1 + reelsSnapshotted,
    error: null,
  });

  return {
    pageId,
    cityName,
    ok: true,
    storiesSeen: 1,
    storiesNew,
    mediaFetched: reels.length,
    reelsSnapshotted,
    error: null,
  };
}

/**
 * Syncs EVERY active connected page using a sliding parallel pool (concurrency = 8).
 * Isolates each account so one slow or failing page never blocks the rest of the fleet.
 */
export async function runHourlySyncJob(options?: {
  mode?: SyncMode;
  jobName?: string;
  onPageStart?: (pageId: string, cityName: string) => void;
  onPageComplete?: (
    result: PageSyncResult,
    completedCount: number,
    totalCount: number
  ) => void;
}): Promise<{
  ranAt: string;
  totalProcessed: number;
  succeeded: number;
  failed: number;
  results: PageSyncResult[];
}> {
  const mode: SyncMode = options?.mode ?? "full";
  const jobName =
    options?.jobName ?? (mode === "daily_live" ? "sync-manual-live" : "sync-hourly");

  const pages = await listPagesSafe(SYSTEM_CTX);
  const targets = pages.filter((p) => p.status === "active" && p.is_connected);

  const results: PageSyncResult[] = new Array(targets.length);
  let nextIndex = 0;
  let completedCount = 0;

  const runWorker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= targets.length) return;
      const page = targets[idx];
      options?.onPageStart?.(page.id, page.city_name);

      let res: PageSyncResult;
      try {
        res = await syncSinglePage(page.id, { jobName, mode });
      } catch (err) {
        res = {
          pageId: page.id,
          cityName: page.city_name,
          ok: false,
          storiesSeen: 0,
          storiesNew: 0,
          mediaFetched: 0,
          reelsSnapshotted: 0,
          error: err instanceof Error ? err.message : "Unhandled sync error",
        };
      }

      results[idx] = res;
      completedCount++;
      options?.onPageComplete?.(res, completedCount, targets.length);
    }
  };

  const workers = Math.min(PAGE_SYNC_CONCURRENCY, targets.length);
  if (workers > 0) {
    await Promise.all(Array.from({ length: workers }, () => runWorker()));
  }

  return {
    ranAt: new Date().toISOString(),
    totalProcessed: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  };
}
