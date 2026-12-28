import crypto from "node:crypto";
import { computeTokenFingerprint, encryptSecret } from "@/lib/crypto";
import type {
  AlertItem,
  AppConfig,
  AuditLog,
  DailyRecord,
  DailyStatus,
  FollowerSnapshot,
  MediaItem,
  MediaSnapshot,
  MonthlySnapshot,
  PageInternal,
  PageSafe,
  Profile,
  ProfileInternal,
  Story,
  SyncLog,
  TokenLog,
} from "@/lib/db/types";
import { computeMonthEndSnapshotForPage } from "@/lib/jobs/close-month";
import {
  addDaysToDateKey,
  getCycleWindowForMonth,
  getZonedMidnightUtc,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export interface DemoDataset {
  storeVersion?: number;
  profiles: ProfileInternal[];
  appConfig: AppConfig;
  pages: PageInternal[];
  stories: Story[];
  media: MediaItem[];
  mediaSnapshots: MediaSnapshot[];
  followerSnapshots: FollowerSnapshot[];
  dailyRecords: DailyRecord[];
  monthlySnapshots: MonthlySnapshot[];
  syncLogs: SyncLog[];
  tokenLogs: TokenLog[];
  alerts: AlertItem[];
  auditLogs: AuditLog[];
}

/** Deterministic PRNG (Mulberry32) so demo data is crisp and reproducible */
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicUuid(tag: string): string {
  const hash = crypto.createHash("sha256").update(tag).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

const IG_CODE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function deterministicIgShortcode(tag: string): string {
  const bytes = crypto.createHash("sha256").update(tag).digest();
  let code = "D";
  for (let i = 0; i < 10; i++) {
    code += IG_CODE_ALPHABET[bytes[i] % IG_CODE_ALPHABET.length];
  }
  return code;
}

interface CityBlueprint {
  city: string;
  handle: string;
  owner: string;
  accountType: "BUSINESS" | "MEDIA_CREATOR";
  tier: "star" | "steady" | "needs_help" | "error_token";
  storyMinOverride: number | null;
  reelMinOverride: number | null;
  monthlyViewsTarget: number | null; // mostly null by default; set on a few to showcase pacing UI
  tokenDaysLeft: number;
}

const CITY_BLUEPRINTS: CityBlueprint[] = [
  { city: "Austin", handle: "launch.austin", owner: "Maya Chen", accountType: "BUSINESS", tier: "star", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: 450000, tokenDaysLeft: 44 },
  { city: "New York", handle: "launch.nyc", owner: "Devon Brooks", accountType: "BUSINESS", tier: "star", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: 650000, tokenDaysLeft: 38 },
  { city: "Chicago", handle: "launch.chicago", owner: "Priya Nair", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 51 },
  { city: "Los Angeles", handle: "launch.la", owner: "Mateo Silva", accountType: "MEDIA_CREATOR", tier: "star", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: 550000, tokenDaysLeft: 29 },
  { city: "Miami", handle: "launch.miami", owner: "Sofia Morales", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 19 },
  { city: "Seattle", handle: "launch.seattle", owner: "Liam O'Connor", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 5 },
  { city: "Denver", handle: "launch.denver", owner: "Hannah Park", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: 300000, tokenDaysLeft: 48 },
  { city: "Boston", handle: "launch.boston", owner: "Noah Carter", accountType: "BUSINESS", tier: "needs_help", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 34 },
  { city: "Atlanta", handle: "launch.atlanta", owner: "Zoe Jenkins", accountType: "MEDIA_CREATOR", tier: "star", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 41 },
  { city: "San Francisco", handle: "launch.sf", owner: "Arjun Patel", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 22 },
  { city: "Nashville", handle: "launch.nashville", owner: "Claire Bennett", accountType: "BUSINESS", tier: "needs_help", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 4 },
  { city: "Dallas", handle: "launch.dallas", owner: "Jordan Wright", accountType: "BUSINESS", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 53 },
  { city: "Phoenix", handle: "launch.phoenix", owner: "Elena Torres", accountType: "BUSINESS", tier: "needs_help", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 27 },
  { city: "Philadelphia", handle: "launch.philly", owner: "Marcus Vance", accountType: "BUSINESS", tier: "error_token", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: -1 },
  { city: "Portland", handle: "launch.portland", owner: "Sienna Kim", accountType: "MEDIA_CREATOR", tier: "steady", storyMinOverride: null, reelMinOverride: null, monthlyViewsTarget: null, tokenDaysLeft: 47 },
];

const REEL_CAPTIONS = [
  "Morning coffee run + our first pop-up drop in town",
  "POV: you found the hidden launch spot before anyone else",
  "3 things locals asked us this week — answered in 30 seconds",
  "Behind the scenes setting up this weekend's street booth",
  "Testing the product with real commuters downtown",
  "Weekend recap — thank you for showing up in huge numbers",
  "Quick walkthrough of what's inside the launch kit",
  "Street interviews: guessing what we're launching next",
  "Countdown to Friday's neighborhood tasting event",
  "Day in the life running the local launch crew",
  "First look at our limited city-edition colorway",
  "How we packed 500 welcome kits before sunrise",
];

/**
 * Generates 15 realistic city pages + 45 days of permanent history + today's live partial data,
 * stories, reels, multi-point media_snapshots (including pre-cycle older reels),
 * sync_logs, token_logs, alerts, and team profiles.
 */
export function generateDemoDataset(now = new Date()): DemoDataset {
  const rng = createRng(20261223);
  const timeZone = "Asia/Kolkata";
  const defaultStoryMin = 15;
  const defaultReelMin = 2;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const profiles: Profile[] = [
    {
      id: "demo-admin-1",
      email: "admin@pagetracker.local",
      name: "Alex Rivera",
      role: "admin",
      status: "active",
      invited_by: null,
      created_at: new Date(now.getTime() - 60 * 86_400_000).toISOString(),
      updated_at: now.toISOString(),
    },
    {
      id: "demo-admin-2",
      email: "ops@pagetracker.local",
      name: "Samira Shah",
      role: "admin",
      status: "active",
      invited_by: "demo-admin-1",
      created_at: new Date(now.getTime() - 25 * 86_400_000).toISOString(),
      updated_at: now.toISOString(),
    },
  ];

  const appConfig: AppConfig = {
    id: 1,
    meta_app_id: "1098765432109876",
    encrypted_meta_app_secret: encryptSecret("demo_meta_app_secret_98a76bc54de3210f"),
    redirect_uri: `${appUrl.replace(/\/$/, "")}/api/instagram/oauth/callback`,
    timezone: timeZone,
    daily_cutoff_hour: 22,
    manager_review_time: "22:30",
    day_grace_hours: 0,
    month_start_day: 1,
    default_story_min: defaultStoryMin,
    default_reel_min: defaultReelMin,
    default_post_min: 0,
    sync_frequency_minutes: 60,
    alert_rules: {
      missed_day: true,
      token_expiring: true,
      token_failed: true,
      sync_failed: true,
    },
    updated_at: now.toISOString(),
  };

  const todayKey = toDateKeyInTimezone(now, timeZone);

  const pages: PageInternal[] = [];
  const stories: Story[] = [];
  const media: MediaItem[] = [];
  const mediaSnapshots: MediaSnapshot[] = [];
  const followerSnapshots: FollowerSnapshot[] = [];
  const dailyRecords: DailyRecord[] = [];
  const syncLogs: SyncLog[] = [];
  const tokenLogs: TokenLog[] = [];
  const alerts: AlertItem[] = [];

  let snapshotIdSeq = 1;
  let followerSnapIdSeq = 1;
  let syncLogIdSeq = 1;
  let tokenLogIdSeq = 1;

  CITY_BLUEPRINTS.forEach((bp, idx) => {
    const pageId = deterministicUuid(`page:${bp.city}`);
    const igUserId = `1784140582300${String(1000 + idx).padStart(4, "0")}`;
    const tokenExpiresAt = new Date(
      now.getTime() + bp.tokenDaysLeft * 86_400_000
    ).toISOString();
    const tokenIssuedAt = new Date(
      now.getTime() - (60 - bp.tokenDaysLeft) * 86_400_000
    ).toISOString();

    const isErrorPage = bp.tier === "error_token";
    const pageStatus = isErrorPage ? "error" : "active";

    const demoTokenPlain = `demo_ig_token_${bp.handle}_${idx + 1}`;
    pages.push({
      id: pageId,
      city_name: bp.city,
      owner_label: bp.owner,
      ig_user_id: igUserId,
      username: bp.handle,
      account_type: bp.accountType,
      encrypted_token: encryptSecret(demoTokenPlain),
      token_kind: "instagram_login",
      token_fingerprint: computeTokenFingerprint(demoTokenPlain),
      token_issued_at: tokenIssuedAt,
      token_expires_at: tokenExpiresAt,
      status: pageStatus,
      last_sync_at: isErrorPage
        ? new Date(now.getTime() - 18 * 3_600_000).toISOString()
        : new Date(now.getTime() - (10 + (idx % 45)) * 60_000).toISOString(),
      last_error: isErrorPage
        ? "OAuthException (190): Error validating access token: Session has expired."
        : null,
      story_min: bp.storyMinOverride,
      reel_min: bp.reelMinOverride,
      post_min: null,
      monthly_views_target: bp.monthlyViewsTarget,
      created_at: new Date(now.getTime() - 55 * 86_400_000).toISOString(),
      updated_at: now.toISOString(),
    });

    const storyMin = bp.storyMinOverride ?? defaultStoryMin;
    const reelMin = bp.reelMinOverride ?? defaultReelMin;

    // Realistic baseline followers & daily growth trajectory across 46 days
    let runningFollowers =
      bp.tier === "star"
        ? 18500 + Math.floor(rng() * 14000)
        : bp.tier === "steady"
          ? 8200 + Math.floor(rng() * 7500)
          : 4100 + Math.floor(rng() * 3800);

    // 45 past locked days + today (dayOffset = 0 is today, live unlocked)
    for (let dayOffset = 45; dayOffset >= 0; dayOffset--) {
      const dateKey = addDaysToDateKey(todayKey, -dayOffset);
      const dayMidnight = getZonedMidnightUtc(dateKey, timeZone);

      const dailyFollowerDelta =
        bp.tier === "star"
          ? 85 + Math.floor(rng() * 145)
          : bp.tier === "steady"
            ? 35 + Math.floor(rng() * 75)
            : bp.tier === "error_token" && dayOffset <= 2
              ? 0
              : 10 + Math.floor(rng() * 35);
      runningFollowers += dailyFollowerDelta;

      const snapAt =
        dayOffset === 0
          ? new Date(now.getTime() - 25 * 60_000)
          : new Date(dayMidnight.getTime() + 21 * 3_600_000);
      followerSnapshots.push({
        id: followerSnapIdSeq++,
        page_id: pageId,
        captured_at: snapAt.toISOString(),
        followers_count: runningFollowers,
      });

      // Determine realistic day outcome
      let outcome: DailyStatus;
      const r = rng();

      if (dayOffset === 0) {
        // Today (in progress — some pages already complete, some partial, 1-2 missed/behind, error page incomplete)
        if (isErrorPage) {
          outcome = "incomplete";
        } else if (idx < 6) {
          outcome = "complete";
        } else if (idx < 12) {
          outcome = "partial";
        } else {
          outcome = "missed";
        }
      } else if (isErrorPage && dayOffset <= 2) {
        outcome = "incomplete";
      } else if (dayOffset === 12 && (idx === 4 || idx === 9)) {
        // Simulated transient Meta outage day -> incomplete (must not penalize!)
        outcome = "incomplete";
      } else if (bp.tier === "star") {
        if (r < 0.88) outcome = "complete";
        else if (r < 0.97) outcome = "partial";
        else outcome = "missed";
      } else if (bp.tier === "steady") {
        if (r < 0.74) outcome = "complete";
        else if (r < 0.90) outcome = "partial";
        else if (r < 0.96) outcome = "missed";
        else outcome = "incomplete";
      } else {
        // needs_help or error_token historical days
        if (r < 0.52) outcome = "complete";
        else if (r < 0.78) outcome = "partial";
        else if (r < 0.95) outcome = "missed";
        else outcome = "incomplete";
      }

      let storiesCount = 0;
      let reelsCount = 0;
      if (outcome === "complete") {
        storiesCount = storyMin + Math.floor(rng() * 5);
        if (dayOffset === 0) {
          // Showcase 2/2 and 3/2 live short reel links right on today's tracker
          if (idx === 2 || idx === 3) reelsCount = Math.max(reelMin + 1, 3); // Chicago & Los Angeles: 3 reels today
          else reelsCount = reelMin; // 2 reels today (hits 2/2 target)
        } else {
          const multiRoll = rng();
          reelsCount = reelMin + (multiRoll < 0.22 ? 1 : 0);
        }
      } else if (outcome === "partial") {
        const partialMode = rng();
        if (partialMode < 0.42 && reelMin >= 2) {
          // Hit stories target (15+), posted 1 of 2 required reels
          storiesCount = storyMin + Math.floor(rng() * 3);
          reelsCount = reelMin - 1;
        } else if (partialMode < 0.75) {
          // Short on stories, hit or nearly hit reels
          storiesCount = Math.max(4, Math.floor(storyMin * (0.35 + rng() * 0.5)));
          reelsCount = dayOffset === 0 && idx === 8 ? reelMin : Math.max(1, reelMin - (rng() < 0.4 ? 1 : 0));
        } else {
          // Hit stories, 0 reels posted
          storiesCount = storyMin + Math.floor(rng() * 2);
          reelsCount = 0;
        }
      } else if (outcome === "incomplete") {
        storiesCount = Math.floor(rng() * 6);
        reelsCount = 0;
      } else {
        storiesCount = 0;
        reelsCount = 0;
      }

      const dayStoryIds: string[] = [];
      const todayAvailableMs = Math.max(
        60_000,
        now.getTime() - dayMidnight.getTime() - 10 * 60_000
      );
      for (let s = 0; s < storiesCount; s++) {
        const storyId = `st_${idx}_${dateKey.replace(/-/g, "")}_${s + 1}`;
        const hourOffset = 8 + (s / Math.max(1, storiesCount)) * 13;
        const postedDate = new Date(
          dayMidnight.getTime() + Math.floor(hourOffset * 3_600_000)
        );
        // Clamp today's timestamps within [dayMidnight + 5m, now - 5m] so early-morning NY time never spills into yesterday
        const safePosted =
          dayOffset === 0 && postedDate.getTime() > now.getTime()
            ? new Date(
                dayMidnight.getTime() +
                  5 * 60_000 +
                  Math.floor(((s + 0.5) / Math.max(1, storiesCount)) * todayAvailableMs)
              )
            : postedDate;

        stories.push({
          id: storyId,
          page_id: pageId,
          posted_at: safePosted.toISOString(),
          permalink: `https://www.instagram.com/stories/${bp.handle}/${storyId}/`,
          first_seen_at: new Date(safePosted.getTime() + 25 * 60_000).toISOString(),
        });
        dayStoryIds.push(storyId);
      }

      const dayReelIds: string[] = [];
      let dayReelViewsSum = 0;
      let hasReelViewData = false;

      for (let rl = 0; rl < reelsCount; rl++) {
        const reelId = `rl_${idx}_${dateKey.replace(/-/g, "")}_${rl + 1}`;
        const shortCode = deterministicIgShortcode(`shortcode:${reelId}`);
        const postedDate = new Date(
          dayMidnight.getTime() + (9 + rl * 4) * 3_600_000 + Math.floor(rng() * 1_800_000)
        );
        const safePosted =
          dayOffset === 0 && postedDate.getTime() > now.getTime()
            ? new Date(
                dayMidnight.getTime() +
                  8 * 60_000 +
                  Math.floor(((rl + 0.5) / Math.max(1, reelsCount)) * todayAvailableMs)
              )
            : postedDate;

        const caption =
          REEL_CAPTIONS[(idx * 7 + dayOffset + rl) % REEL_CAPTIONS.length] +
          ` — #${bp.city.replace(/\s+/g, "")}`;

        media.push({
          id: reelId,
          page_id: pageId,
          media_product_type: "REELS",
          posted_at: safePosted.toISOString(),
          permalink: `https://www.instagram.com/reel/${shortCode}/`,
          caption,
          first_seen_at: new Date(safePosted.getTime() + 30 * 60_000).toISOString(),
        });
        dayReelIds.push(reelId);

        // Base view scale varies by city tier + viral spikes
        const tierMult = bp.tier === "star" ? 1.55 : bp.tier === "steady" ? 1.0 : 0.65;
        const viralBoost = rng() < 0.08 ? 3.4 : 1.0;
        const finalViews = Math.round((4800 + rng() * 16000) * tierMult * viralBoost);

        // Simulate empty API insight dataset (NULL, never 0!) on ~3% of very fresh reels
        const noInsightDataYet = dayOffset === 0 && rl === 0 && idx % 7 === 0;

        if (noInsightDataYet) {
          mediaSnapshots.push({
            id: snapshotIdSeq++,
            media_id: reelId,
            captured_at: new Date(now.getTime() - 20 * 60_000).toISOString(),
            views: null,
            reach: null,
            likes: null,
            comments: null,
            shares: null,
            saved: null,
          });
        } else {
          // Create 2-3 snapshots so snapshot-delta monthly views (including older reels!) works authentically
          const snap1At = new Date(
            Math.min(now.getTime() - 3_600_000, safePosted.getTime() + 8 * 3_600_000)
          );
          const v1 = Math.round(finalViews * 0.62);
          mediaSnapshots.push({
            id: snapshotIdSeq++,
            media_id: reelId,
            captured_at: snap1At.toISOString(),
            views: v1,
            reach: Math.round(v1 * 0.78),
            likes: Math.round(v1 * 0.052),
            comments: Math.round(v1 * 0.004),
            shares: Math.round(v1 * 0.011),
            saved: Math.round(v1 * 0.018),
          });

          // If reel was posted before current month start, add a mid-cycle snapshot so older reels gain views inside current cycle
          if (dayOffset >= 3) {
            const snap2At = new Date(
              Math.min(
                now.getTime() - 45 * 60_000,
                dayOffset > 24
                  ? now.getTime() - 3 * 86_400_000 // inside current month for older reels!
                  : safePosted.getTime() + 48 * 3_600_000
              )
            );
            mediaSnapshots.push({
              id: snapshotIdSeq++,
              media_id: reelId,
              captured_at: snap2At.toISOString(),
              views: finalViews,
              reach: Math.round(finalViews * 0.79),
              likes: Math.round(finalViews * 0.056),
              comments: Math.round(finalViews * 0.0045),
              shares: Math.round(finalViews * 0.013),
              saved: Math.round(finalViews * 0.021),
            });
          } else {
            // Recent reel latest snapshot
            mediaSnapshots.push({
              id: snapshotIdSeq++,
              media_id: reelId,
              captured_at: new Date(now.getTime() - 15 * 60_000).toISOString(),
              views: finalViews,
              reach: Math.round(finalViews * 0.78),
              likes: Math.round(finalViews * 0.055),
              comments: Math.round(finalViews * 0.0042),
              shares: Math.round(finalViews * 0.012),
              saved: Math.round(finalViews * 0.02),
            });
          }

          dayReelViewsSum += finalViews;
          hasReelViewData = true;
        }
      }

      // Past days are locked after midnight + 3h grace window; today is unlocked (live)
      if (dayOffset > 0) {
        const nextDayMidnight = getZonedMidnightUtc(
          addDaysToDateKey(dateKey, 1),
          timeZone
        );
        const lockedAt = new Date(
          nextDayMidnight.getTime() + 3 * 3_600_000 + 15 * 60_000
        ).toISOString();

        dailyRecords.push({
          id: deterministicUuid(`dr:${pageId}:${dateKey}`),
          page_id: pageId,
          date: dateKey,
          stories_count: storiesCount,
          reels_count: reelsCount,
          story_min: storyMin,
          reel_min: reelMin,
          reel_views_that_day:
            reelsCount === 0 ? null : hasReelViewData ? dayReelViewsSum : null,
          status: outcome,
          story_ids: dayStoryIds,
          reel_ids: dayReelIds,
          locked_at: lockedAt,
          created_at: lockedAt,
          updated_at: lockedAt,
        });
      }

      // Sync logs for recent 7 days
      if (dayOffset <= 6) {
        const failed = outcome === "incomplete";
        const logStart = new Date(
          Math.min(now.getTime() - 20 * 60_000, dayMidnight.getTime() + 16 * 3_600_000)
        );
        syncLogs.push({
          id: syncLogIdSeq++,
          page_id: pageId,
          job: "sync-hourly",
          started_at: logStart.toISOString(),
          finished_at: new Date(logStart.getTime() + 2400).toISOString(),
          ok: !failed,
          items_fetched: failed ? 0 : storiesCount + reelsCount,
          error: failed
            ? isErrorPage
              ? "OAuthException (190): Access token expired"
              : "HTTP 503: Temporary Meta Graph API timeout"
            : null,
        });
      }
    }

    // Token logs
    if (isErrorPage) {
      tokenLogs.push({
        id: tokenLogIdSeq++,
        page_id: pageId,
        action: "fail",
        at: new Date(now.getTime() - 16 * 3_600_000).toISOString(),
        detail: "Token refresh failed (code 190): token already expired; reconnect required.",
      });
    } else if (bp.tokenDaysLeft <= 7) {
      tokenLogs.push({
        id: tokenLogIdSeq++,
        page_id: pageId,
        action: "expire_warning",
        at: new Date(now.getTime() - 6 * 3_600_000).toISOString(),
        detail: `Access token expires in ${bp.tokenDaysLeft} days.`,
      });
    } else {
      tokenLogs.push({
        id: tokenLogIdSeq++,
        page_id: pageId,
        action: "refresh",
        at: new Date(now.getTime() - 5 * 86_400_000).toISOString(),
        detail: "Refreshed 60-day long-lived token successfully.",
      });
    }

    // Realistic alerts
    if (isErrorPage) {
      alerts.push({
        id: deterministicUuid(`alert:token_failed:${pageId}`),
        page_id: pageId,
        type: "token_failed",
        message: `${bp.city} (@${bp.handle}) access token expired and refresh failed. Reconnect via Instagram Login.`,
        created_at: new Date(now.getTime() - 16 * 3_600_000).toISOString(),
        resolved_at: null,
      });
      alerts.push({
        id: deterministicUuid(`alert:sync_failed:${pageId}`),
        page_id: pageId,
        type: "sync_failed",
        message: `${bp.city} (@${bp.handle}) hourly sync failed: OAuthException (190).`,
        created_at: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
        resolved_at: null,
      });
    }

    if (!isErrorPage && bp.tokenDaysLeft <= 7) {
      alerts.push({
        id: deterministicUuid(`alert:token_expiring:${pageId}`),
        page_id: pageId,
        type: "token_expiring",
        message: `${bp.city} (@${bp.handle}) token expires in ${bp.tokenDaysLeft} days.`,
        created_at: new Date(now.getTime() - 6 * 3_600_000).toISOString(),
        resolved_at: null,
      });
    }

    // Add missed_day alerts for recent missed/partial days on a few pages
    const recentMissed = dailyRecords.filter(
      (d) =>
        d.page_id === pageId &&
        d.status === "missed" &&
        d.date >= addDaysToDateKey(todayKey, -4)
    );
    for (const m of recentMissed) {
      alerts.push({
        id: deterministicUuid(`alert:missed:${pageId}:${m.date}`),
        page_id: pageId,
        type: "missed_day",
        message: `${bp.city} (@${bp.handle}) missed daily minimum on ${m.date} (0/${m.story_min} stories, 0/${m.reel_min} reels).`,
        created_at: m.locked_at ?? now.toISOString(),
        resolved_at: m.date < addDaysToDateKey(todayKey, -2) ? now.toISOString() : null,
      });
    }
  });

  // Sort alerts newest first
  alerts.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  // =========================================================================
  // Permanent Locked Monthly Snapshots (Full Prior Year + All Completed Months
  // of Current Year) — enables immediate Year-over-Year comparison & archive!
  // Uses a dedicated RNG so none of the live 45-day demo data shifts.
  // =========================================================================
  const archiveRng = createRng(20250101);
  const monthlySnapshots: MonthlySnapshot[] = [];
  const curYear = Number(todayKey.slice(0, 4));
  const curMonth = Number(todayKey.slice(5, 7));
  const prevMonth = curMonth === 1 ? 12 : curMonth - 1;
  const prevYear = curMonth === 1 ? curYear - 1 : curYear;

  const toSafe = (p: PageInternal): PageSafe => ({
    id: p.id,
    city_name: p.city_name,
    owner_label: p.owner_label,
    ig_user_id: p.ig_user_id,
    username: p.username,
    account_type: p.account_type,
    is_connected: Boolean(p.encrypted_token),
    token_issued_at: p.token_issued_at,
    token_expires_at: p.token_expires_at,
    status: p.status,
    last_sync_at: p.last_sync_at,
    last_error: p.last_error,
    story_min: p.story_min,
    reel_min: p.reel_min,
    post_min: p.post_min,
    monthly_views_target: p.monthly_views_target,
    created_at: p.created_at,
    updated_at: p.updated_at,
  });

  // Build ordered list of closed months: Jan..Dec of (curYear - 1), then Jan..(curMonth - 1) of curYear
  const closedMonths: Array<{ year: number; month: number }> = [];
  for (let m = 1; m <= 12; m++) {
    closedMonths.push({ year: curYear - 1, month: m });
  }
  for (let m = 1; m < curMonth; m++) {
    closedMonths.push({ year: curYear, month: m });
  }

  CITY_BLUEPRINTS.forEach((bp, idx) => {
    const page = pages[idx];
    const safePage = toSafe(page);
    const tierBaseViews =
      bp.tier === "star"
        ? 520_000 + (idx % 4) * 95_000
        : bp.tier === "steady"
          ? 275_000 + (idx % 5) * 42_000
          : 115_000 + (idx % 3) * 28_000;
    const tierBaseReels =
      bp.tier === "star"
        ? 58 + (bp.reelMinOverride && bp.reelMinOverride > 2 ? 12 : 0)
        : bp.tier === "steady"
          ? 48
          : 32;
    const tierBaseStories =
      bp.tier === "star"
        ? 485 + (bp.storyMinOverride && bp.storyMinOverride > 15 ? 75 : 0)
        : bp.tier === "steady"
          ? 410
          : 270;
    const tierBaseFollowers =
      bp.tier === "star" ? 13_500 + idx * 900 : bp.tier === "steady" ? 6_800 + idx * 320 : 3_200 + idx * 180;
    let archiveFollowers = tierBaseFollowers;

    for (const cm of closedMonths) {
      const cycle = getCycleWindowForMonth(cm.year, cm.month, 1, timeZone, now);
      const lockedAtIso = new Date(
        cycle.endUtc.getTime() + 3 * 3_600_000 + 15 * 60_000
      ).toISOString();

      // For the immediately previous month (Nov 2026), compute directly from real Nov demo data
      // so month_end_reel_views matches frozen Nov 30 snapshots while live Nov reels show late Dec growth!
      if (cm.year === prevYear && cm.month === prevMonth) {
        const computed = computeMonthEndSnapshotForPage({
          page: safePage,
          cycle,
          dailyRecords,
          stories,
          reels: media,
          mediaSnapshots,
          followerSnapshots,
          lockedAtIso,
        });
        monthlySnapshots.push({
          id: deterministicUuid(`ms:${page.id}:${cm.year}-${cm.month}`),
          ...computed,
          created_at: lockedAtIso,
          updated_at: lockedAtIso,
        });
        continue;
      }

      const isPriorYear = cm.year === curYear - 1;
      // Realistic seasonal curve + YoY ramp (~+24% to +36% for Star/Steady, mixed for needs_help)
      const monthRamp = 0.78 + (cm.month / 12) * 0.28;
      const yoyFactor = isPriorYear
        ? bp.tier === "star"
          ? 0.72
          : bp.tier === "steady"
            ? 0.78
            : 0.88
        : 1.0;
      const jitter = 0.88 + archiveRng() * 0.24;

      const reelsPublished = Math.max(
        10,
        Math.round(tierBaseReels * (isPriorYear ? 0.88 : 1.0) * (0.9 + archiveRng() * 0.2))
      );
      const monthEndReelViews = Math.round(
        tierBaseViews * monthRamp * yoyFactor * jitter
      );
      // Late views gained from older reels add ~22–38% on top of that month's newly published reels
      const lateViewsFactor = 1.22 + archiveRng() * 0.16;
      const monthEndViewsGained = Math.round(monthEndReelViews * lateViewsFactor);
      const monthEndReach = Math.round(monthEndReelViews * 0.78);

      const totalDays = cycle.totalDays;
      const daysIncomplete = archiveRng() < 0.2 ? 1 : 0;
      const countable = totalDays - daysIncomplete;
      const baseCompliance =
        bp.tier === "star"
          ? isPriorYear
            ? 0.84
            : 0.91
          : bp.tier === "steady"
            ? isPriorYear
              ? 0.72
              : 0.79
            : isPriorYear
              ? 0.56
              : 0.54;
      const daysComplete = Math.min(
        countable,
        Math.max(0, Math.round(countable * (baseCompliance + (archiveRng() - 0.5) * 0.08)))
      );
      const remaining = countable - daysComplete;
      const daysPartial = Math.round(remaining * 0.62);
      const daysMissed = Math.max(0, remaining - daysPartial);
      const completionPct =
        countable > 0
          ? Math.round((daysComplete / countable) * 1000) / 10
          : null;

      const storiesPublished = Math.max(
        60,
        Math.round(tierBaseStories * (isPriorYear ? 0.9 : 1.0) * (0.92 + archiveRng() * 0.16))
      );

      const monthlyFollowerGain = Math.round(
        (bp.tier === "star"
          ? 2400
          : bp.tier === "steady"
            ? 1250
            : 480) *
          yoyFactor *
          monthRamp *
          (0.85 + archiveRng() * 0.3)
      );
      const fStart = archiveFollowers;
      const fEnd = fStart + monthlyFollowerGain;
      archiveFollowers = fEnd;

      monthlySnapshots.push({
        id: deterministicUuid(`ms:${page.id}:${cm.year}-${cm.month}`),
        page_id: page.id,
        year: cm.year,
        month: cm.month,
        cycle_start: cycle.startDateKey,
        cycle_end: cycle.endDateKey,
        reels_published: reelsPublished,
        stories_published: storiesPublished,
        month_end_reel_views: monthEndReelViews,
        month_end_views_gained: monthEndViewsGained,
        month_end_reach: monthEndReach,
        followers_start: fStart,
        followers_end: fEnd,
        followers_gained: monthlyFollowerGain,
        days_complete: daysComplete,
        days_partial: daysPartial,
        days_missed: daysMissed,
        days_incomplete: daysIncomplete,
        completion_pct: completionPct,
        locked_at: lockedAtIso,
        created_at: lockedAtIso,
        updated_at: lockedAtIso,
      });
    }
  });

  const auditLogs: AuditLog[] = [
    {
      id: 4,
      actor_id: "demo-admin-1",
      actor_email: "admin@pagetracker.local",
      action: "page.token_saved",
      target_type: "page",
      target_id: pages[0]?.id ?? null,
      summary: `Verified, AES-256-GCM encrypted & stored token for ${pages[0]?.city_name ?? "Austin"} (@${pages[0]?.username ?? "launch.austin"}, ${pages[0]?.token_fingerprint ?? "sha256:verified"}).`,
      ip_address: "127.0.0.1",
      ok: true,
      created_at: new Date(now.getTime() - 25 * 60_000).toISOString(),
    },
    {
      id: 3,
      actor_id: "demo-admin-1",
      actor_email: "admin@pagetracker.local",
      action: "settings.sync_rules_updated",
      target_type: "app_config",
      target_id: "1",
      summary: "Updated daily rules: Asia/Kolkata (IST), 10:00 PM cutoff, 10:30 PM manager check, 15 stories + 2 reels/day.",
      ip_address: "127.0.0.1",
      ok: true,
      created_at: new Date(now.getTime() - 95 * 60_000).toISOString(),
    },
    {
      id: 2,
      actor_id: "system",
      actor_email: "cron@pagetracker.system",
      action: "cron.sync_hourly",
      target_type: "cron",
      target_id: "sync-hourly",
      summary: "Completed hourly sync across 15 city pages (14 succeeded, 1 token auth error on Philadelphia).",
      ip_address: "internal",
      ok: true,
      created_at: new Date(now.getTime() - 120 * 60_000).toISOString(),
    },
    {
      id: 1,
      actor_id: "demo-admin-1",
      actor_email: "admin@pagetracker.local",
      action: "super_admin.granted",
      target_type: "profile",
      target_id: "demo-admin-2",
      summary: "Granted Super Admin access to ops@pagetracker.local (Samira Shah).",
      ip_address: "127.0.0.1",
      ok: true,
      created_at: new Date(now.getTime() - 24 * 3_600_000).toISOString(),
    },
  ];

  return {
    storeVersion: 7,
    profiles,
    appConfig,
    pages,
    stories,
    media,
    mediaSnapshots,
    followerSnapshots,
    dailyRecords,
    monthlySnapshots,
    syncLogs,
    tokenLogs,
    alerts,
    auditLogs,
  };
}
