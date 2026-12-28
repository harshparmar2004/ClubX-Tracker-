import type { MediaItem } from "@/lib/db/types";
import { isTrackableFeedMedia } from "@/lib/metrics/media";
import { toDateKeyInTimezone } from "@/lib/metrics/timezone";

export type ReelSyncTier = "hot_0_7d" | "active_8_30d" | "archive_31d_plus";

export interface PlannedReelSync {
  reel: MediaItem;
  tier: ReelSyncTier;
  snapshotBucket: string;
}

export interface ReelSyncPlan {
  selected: PlannedReelSync[];
  counts: {
    hot_0_7d: number;
    active_8_30d: number;
    archive_31d_plus: number;
    deferredArchive: number;
  };
}

export const SYNC_TIER_DEFAULTS = {
  /** 0–7 days old: peak growth window -> refresh every ~2 hours */
  hotMaxAgeDays: 7,
  hotCooldownMs: 110 * 60_000,

  /** 8–30 days old: active month -> refresh every ~12 hours */
  activeMaxAgeDays: 30,
  activeCooldownMs: 11.5 * 3_600_000,

  /** 31+ days old: stalest-first round-robin, max 12/page/run (~288/day/page) */
  archiveCooldownMs: 23 * 3_600_000,
  maxArchivePerRun: 12,
} as const;

/**
 * Computes the storage-efficient upsert bucket for a reel snapshot:
 * - Reels <= 30 days old: "d:YYYY-MM-DD" (1 row per reel per day — 24x smaller than hourly inserts)
 * - Reels > 30 days old:  "m:YYYY-MM"   (1 row per reel per month — captures late viral growth forever)
 */
export function computeSnapshotBucket(
  reelPostedAtIso: string,
  now: Date,
  timeZone: string
): string {
  const ageDays =
    (now.getTime() - new Date(reelPostedAtIso).getTime()) / 86_400_000;
  const todayKey = toDateKeyInTimezone(now, timeZone); // YYYY-MM-DD
  if (ageDays <= SYNC_TIER_DEFAULTS.activeMaxAgeDays) {
    return `d:${todayKey}`;
  }
  return `m:${todayKey.slice(0, 7)}`;
}

/**
 * Selects which reels for a page should be refreshed in this hourly run using
 * a rate-limit-safe tiered + stalest-first round-robin budget:
 *
 * - 0–7 days old: every ~2 hours (~7 calls/hr/page)
 * - 8–30 days old: every ~12 hours (~3 calls/hr/page)
 * - 31+ days old: stalest-first round-robin capped at 12 reels/page/run
 *   (288 old reels/day/page -> even 1,000 old reels refresh every ~3.5 days!)
 * Total steady-state load: ~24 calls/hr/page (~12% of Meta's 200 calls/hr/page limit).
 */
export function selectReelsForSnapshotSync(params: {
  reels: MediaItem[];
  latestSnapTimeByMedia: Map<string, number>;
  now: Date;
  timeZone: string;
  forceAll?: boolean;
  maxArchivePerRun?: number;
  hotCooldownMs?: number;
}): ReelSyncPlan {
  const {
    reels,
    latestSnapTimeByMedia,
    now,
    timeZone,
    forceAll = false,
    maxArchivePerRun = SYNC_TIER_DEFAULTS.maxArchivePerRun,
    hotCooldownMs = SYNC_TIER_DEFAULTS.hotCooldownMs,
  } = params;

  const nowMs = now.getTime();
  const hotSelected: PlannedReelSync[] = [];
  const activeSelected: PlannedReelSync[] = [];
  const archiveCandidates: Array<{
    reel: MediaItem;
    lastSnapMs: number;
    snapshotBucket: string;
  }> = [];

  for (const reel of reels) {
    if (!isTrackableFeedMedia(reel)) continue;
    const ageDays = Math.max(
      0,
      (nowMs - new Date(reel.posted_at).getTime()) / 86_400_000
    );
    const lastSnapMs = latestSnapTimeByMedia.get(reel.id) ?? 0;
    const sinceLastSnapMs = nowMs - lastSnapMs;
    const snapshotBucket = computeSnapshotBucket(reel.posted_at, now, timeZone);

    if (ageDays <= SYNC_TIER_DEFAULTS.hotMaxAgeDays) {
      if (
        forceAll ||
        lastSnapMs === 0 ||
        sinceLastSnapMs >= hotCooldownMs
      ) {
        hotSelected.push({ reel, tier: "hot_0_7d", snapshotBucket });
      }
    } else if (ageDays <= SYNC_TIER_DEFAULTS.activeMaxAgeDays) {
      if (
        forceAll ||
        lastSnapMs === 0 ||
        sinceLastSnapMs >= SYNC_TIER_DEFAULTS.activeCooldownMs
      ) {
        activeSelected.push({ reel, tier: "active_8_30d", snapshotBucket });
      }
    } else {
      if (
        forceAll ||
        lastSnapMs === 0 ||
        sinceLastSnapMs >= SYNC_TIER_DEFAULTS.archiveCooldownMs
      ) {
        archiveCandidates.push({ reel, lastSnapMs, snapshotBucket });
      }
    }
  }

  // Stalest-first round-robin for older reels (> 30 days): never-snapshotted first,
  // then oldest last-checked timestamp so every old reel cycles fairly forever.
  archiveCandidates.sort((a, b) => a.lastSnapMs - b.lastSnapMs);

  const archiveLimit = forceAll
    ? archiveCandidates.length
    : Math.max(0, maxArchivePerRun);
  const chosenArchive = archiveCandidates.slice(0, archiveLimit);
  const deferredArchive = Math.max(
    0,
    archiveCandidates.length - chosenArchive.length
  );

  const archiveSelected: PlannedReelSync[] = chosenArchive.map((c) => ({
    reel: c.reel,
    tier: "archive_31d_plus",
    snapshotBucket: c.snapshotBucket,
  }));

  return {
    selected: [...hotSelected, ...activeSelected, ...archiveSelected],
    counts: {
      hot_0_7d: hotSelected.length,
      active_8_30d: activeSelected.length,
      archive_31d_plus: archiveSelected.length,
      deferredArchive,
    },
  };
}
