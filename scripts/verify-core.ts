import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import {
  cachedQuery,
  clearAllServerCache,
  invalidateCachePrefixes,
} from "../src/lib/cache/memory-cache";
import {
  computeTokenFingerprint,
  decryptSecret,
  encryptSecret,
  hashPassword,
  maskSecret,
  redactSecrets,
  signToken,
  verifyPassword,
  verifySignedToken,
} from "../src/lib/crypto";
import { computeDailyStatus, summarizeCompliance } from "../src/lib/metrics/status";
import {
  computeDailyLevel,
  computeDailyWorkPercent,
  computeMonthlyLevel,
} from "../src/lib/metrics/levels";
import {
  classifyContentKind,
  formatPostsCarouselsSummary,
  getContentKindLabel,
  isTrackableFeedMedia,
} from "../src/lib/metrics/media";
import {
  buildDailyBehindReport,
  buildMonthlyFleetReport,
  buildWeeklyBehindReport,
} from "../src/lib/format-report";
import { buildCsvString } from "../src/lib/export/csv";
import {
  buildCumulativeMonthlyViewsSeries,
  computeMonthlyReelViews,
} from "../src/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "../src/lib/metrics/daily-resolver";
import {
  formatHourLabel12h,
  getCycleWindowForMonth,
  getDailyDeadlineState,
  getDayComplianceWindowUtc,
  isDayPastGraceWindow,
} from "../src/lib/metrics/timezone";
import {
  computeSnapshotBucket,
  selectReelsForSnapshotSync,
} from "../src/lib/jobs/sync-scheduler";
import { computeMonthEndSnapshotForPage } from "../src/lib/jobs/close-month";
import type { DailyRecord, MediaItem, MediaSnapshot, PageSafe } from "../src/lib/db/types";

// 1. AES-256-GCM round-trip + tamper rejection
const rawSecret = "IGQVJ_super_secret_token_value_1234567890";
const enc = encryptSecret(rawSecret);
assert.ok(enc.startsWith("enc:v1:"), "Encrypted payload must have enc:v1 prefix");
assert.notEqual(enc, rawSecret, "Ciphertext must not contain plaintext");
assert.equal(decryptSecret(enc), rawSecret, "Decrypted secret must match original");
assert.equal(maskSecret(rawSecret).includes("super_secret"), false, "Masked secret must hide middle");

// 2. Signed OAuth state token round-trip
const state = signToken({ adminUserId: "u1", cityName: "Austin" }, 120);
const verified = verifySignedToken<{ adminUserId: string; cityName: string }>(state);
assert.equal(verified?.cityName, "Austin");
assert.equal(verifySignedToken(`${state}tamper`), null, "Tampered token must fail verification");

// 3. Daily status rules & incomplete non-penalization (default target: 15 stories + 2 reels/day)
assert.equal(
  computeDailyStatus({ storiesCount: 15, reelsCount: 2, storyMin: 15, reelMin: 2, isSyncUnreliable: false }),
  "complete"
);
assert.equal(
  computeDailyStatus({ storiesCount: 15, reelsCount: 3, storyMin: 15, reelMin: 2, isSyncUnreliable: false }),
  "complete"
);
assert.equal(
  computeDailyStatus({ storiesCount: 15, reelsCount: 1, storyMin: 15, reelMin: 2, isSyncUnreliable: false }),
  "partial",
  "15 stories + only 1 of 2 required reels must be partial"
);
assert.equal(
  computeDailyStatus({ storiesCount: 14, reelsCount: 2, storyMin: 15, reelMin: 2, isSyncUnreliable: false }),
  "partial"
);
assert.equal(
  computeDailyStatus({ storiesCount: 0, reelsCount: 0, storyMin: 15, reelMin: 2, isSyncUnreliable: false }),
  "missed"
);
assert.equal(
  computeDailyStatus({ storiesCount: 2, reelsCount: 0, storyMin: 15, reelMin: 2, isSyncUnreliable: true }),
  "incomplete"
);
// Even if sync had errors, hitting both targets still counts as complete
assert.equal(
  computeDailyStatus({ storiesCount: 16, reelsCount: 2, storyMin: 15, reelMin: 2, isSyncUnreliable: true }),
  "complete"
);

const mockRecords: DailyRecord[] = [
  { id: "1", page_id: "p1", date: "2026-12-01", stories_count: 15, reels_count: 1, story_min: 15, reel_min: 1, reel_views_that_day: 1000, status: "complete", story_ids: [], reel_ids: [], locked_at: "2026-12-02T08:00:00Z", created_at: "", updated_at: "" },
  { id: "2", page_id: "p1", date: "2026-12-02", stories_count: 10, reels_count: 1, story_min: 15, reel_min: 1, reel_views_that_day: 500, status: "partial", story_ids: [], reel_ids: [], locked_at: "2026-12-03T08:00:00Z", created_at: "", updated_at: "" },
  { id: "3", page_id: "p1", date: "2026-12-03", stories_count: 0, reels_count: 0, story_min: 15, reel_min: 1, reel_views_that_day: null, status: "incomplete", story_ids: [], reel_ids: [], locked_at: "2026-12-04T08:00:00Z", created_at: "", updated_at: "" },
];
const summary = summarizeCompliance(mockRecords);
assert.equal(summary.countableDays, 2, "Incomplete days must be excluded from countable denominator");
assert.equal(summary.completionPct, 50, "1 of 2 countable days complete = 50%");

// 4. Grace window check (America/New_York EST = UTC-5 in Dec)
// 2026-12-10 ends at 2026-12-11T05:00:00Z; +3h grace = 2026-12-11T08:00:00Z
assert.equal(
  isDayPastGraceWindow("2026-12-10", "America/New_York", 3, new Date("2026-12-11T07:59:00Z")),
  false
);
assert.equal(
  isDayPastGraceWindow("2026-12-10", "America/New_York", 3, new Date("2026-12-11T08:01:00Z")),
  true
);

// 5. Monthly views: Headline (cycle reels) vs Snapshot-Delta (incl. older reels) + NULL preservation
const cycle = getCycleWindowForMonth(2026, 12, 1, "UTC", new Date("2026-12-20T12:00:00Z"));
const reels: MediaItem[] = [
  { id: "old_reel", page_id: "p1", media_product_type: "REELS", posted_at: "2026-11-20T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "new_reel", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-05T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "null_reel", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-10T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
];
const snapshots: MediaSnapshot[] = [
  { id: 1, media_id: "old_reel", captured_at: "2026-11-30T23:00:00Z", views: 10000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 2, media_id: "old_reel", captured_at: "2026-12-15T12:00:00Z", views: 14500, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 3, media_id: "new_reel", captured_at: "2026-12-15T12:00:00Z", views: 8000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 4, media_id: "null_reel", captured_at: "2026-12-15T12:00:00Z", views: null, reach: null, likes: null, comments: null, shares: null, saved: null },
];
const mv = computeMonthlyReelViews({ reels, snapshots, cycle });
assert.equal(mv.cycleReelViews, 8000, "Headline views = views on reels posted in cycle");
assert.equal(mv.cycleViewsGained, 12500, "Gained views = 8000 (new) + 4500 (older reel delta)");
assert.equal(mv.reelsWithViewData, 1);
assert.equal(mv.reelsWithoutViewData, 1, "NULL metric reel must count as without view data, not 0");
assert.equal(mv.reelsPublishedInCycle, 2, "Must count all reels published in month regardless of NULL insights");
assert.equal(mv.avgViewsPerReel, 8000, "Avg views/reel excludes NULL reels cleanly");

// 6. Jan 1 -> Jan 30 Monthly Reel Views accumulation & cumulative monthly curve
const janCycle = getCycleWindowForMonth(2026, 1, 1, "UTC", new Date("2026-01-30T18:00:00Z"));
const janReels: MediaItem[] = [
  { id: "r_jan1", page_id: "p1", media_product_type: "REELS", posted_at: "2026-01-01T10:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "r_jan10_a", page_id: "p1", media_product_type: "REELS", posted_at: "2026-01-10T09:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "r_jan10_b", page_id: "p1", media_product_type: "REELS", posted_at: "2026-01-10T18:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "r_jan28", page_id: "p1", media_product_type: "REELS", posted_at: "2026-01-28T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
];
const janSnaps: MediaSnapshot[] = [
  // Jan 1 reel grows from 500 -> 15,000 -> 42,000 by Jan 30!
  { id: 10, media_id: "r_jan1", captured_at: "2026-01-01T20:00:00Z", views: 500, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 11, media_id: "r_jan1", captured_at: "2026-01-15T12:00:00Z", views: 15000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 12, media_id: "r_jan1", captured_at: "2026-01-30T12:00:00Z", views: 42000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 13, media_id: "r_jan10_a", captured_at: "2026-01-30T12:00:00Z", views: 12000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 14, media_id: "r_jan10_b", captured_at: "2026-01-30T12:00:00Z", views: 8000, reach: null, likes: null, comments: null, shares: null, saved: null },
  { id: 15, media_id: "r_jan28", captured_at: "2026-01-30T12:00:00Z", views: 3000, reach: null, likes: null, comments: null, shares: null, saved: null },
];
const janMonthly = computeMonthlyReelViews({ reels: janReels, snapshots: janSnaps, cycle: janCycle });
assert.equal(janMonthly.reelsPublishedInCycle, 4, "All 4 January reels counted");
assert.equal(janMonthly.cycleReelViews, 65000, "Monthly views = 42k + 12k + 8k + 3k = 65k");
assert.equal(janMonthly.avgViewsPerReel, 16250, "Avg views/reel = 65000 / 4");

const janSeries = buildCumulativeMonthlyViewsSeries({
  reels: janReels,
  snapshots: janSnaps,
  cycle: janCycle,
  dateKeys: ["2026-01-01", "2026-01-15", "2026-01-30"],
  timeZone: "UTC",
});
assert.equal(janSeries[0].cumulativeViews, 500);
assert.equal(janSeries[0].cumulativeReels, 1);
assert.equal(janSeries[1].cumulativeReels, 3);
assert.equal(janSeries[2].cumulativeViews, 65000, "End-of-month cumulative matches exact Monthly Reel Views");
assert.equal(janSeries[2].cumulativeReels, 4);

// 7. Tiered + stalest-first round-robin sync scheduler & daily/monthly snapshot buckets
const testNow = new Date("2026-12-24T15:00:00Z");
assert.equal(
  computeSnapshotBucket("2026-12-20T12:00:00Z", testNow, "America/New_York"),
  "d:2026-12-24",
  "Reels <= 30d old must use daily upsert bucket"
);
assert.equal(
  computeSnapshotBucket("2026-10-01T12:00:00Z", testNow, "America/New_York"),
  "m:2026-12",
  "Reels > 30d old must use monthly upsert bucket"
);

const schedReels: MediaItem[] = [
  // Hot (2d old): checked 3h ago -> due; checked 30m ago -> skip
  { id: "hot_due", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-22T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "hot_fresh", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-22T14:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  // Active (15d old): checked 13h ago -> due; checked 4h ago -> skip
  { id: "act_due", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-09T12:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "act_fresh", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-09T14:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  // 25 old reels (90d+ old): stalest-first, must cap at 12!
  ...Array.from({ length: 25 }, (_, i) => ({
    id: `old_${i}`,
    page_id: "p1",
    media_product_type: "REELS",
    posted_at: "2026-06-15T12:00:00Z",
    permalink: null,
    caption: null,
    first_seen_at: "",
  })),
];
const lastSnapMap = new Map<string, number>([
  ["hot_due", testNow.getTime() - 3 * 3_600_000],
  ["hot_fresh", testNow.getTime() - 30 * 60_000],
  ["act_due", testNow.getTime() - 13 * 3_600_000],
  ["act_fresh", testNow.getTime() - 4 * 3_600_000],
]);
for (let i = 1; i < 25; i++) {
  // old_0 has never been snapshotted (must be picked FIRST), old_1..24 checked 2..25 days ago
  lastSnapMap.set(`old_${i}`, testNow.getTime() - (i + 1) * 86_400_000);
}
const plan = selectReelsForSnapshotSync({
  reels: schedReels,
  latestSnapTimeByMedia: lastSnapMap,
  now: testNow,
  timeZone: "America/New_York",
});
assert.equal(plan.counts.hot_0_7d, 1, "Only hot_due selected in 0-7d tier");
assert.equal(plan.counts.active_8_30d, 1, "Only act_due selected in 8-30d tier");
assert.equal(plan.counts.archive_31d_plus, 12, "Archive tier strictly capped at 12 per run");
assert.equal(plan.counts.deferredArchive, 13, "Remaining 13 old reels deferred to next hourly run");
const pickedArchiveIds = plan.selected
  .filter((x) => x.tier === "archive_31d_plus")
  .map((x) => x.reel.id);
assert.equal(pickedArchiveIds[0], "old_0", "Never-snapshotted old reel prioritized first");
assert.equal(pickedArchiveIds[1], "old_24", "Stalest checked old reel prioritized second");

// 8. Frozen Month-End Snapshot vs Late Viral Growth (fair YoY comparison!)
const mockPage: PageSafe = {
  id: "p1",
  city_name: "Austin",
  owner_label: "Maya",
  ig_user_id: "123",
  username: "launch.austin",
  account_type: "BUSINESS",
  is_connected: true,
  token_issued_at: null,
  token_expires_at: null,
  status: "active",
  last_sync_at: null,
  last_error: null,
  story_min: 15,
  reel_min: 1,
  post_min: null,
  monthly_views_target: null,
  created_at: "",
  updated_at: "",
};
const lateViralReel: MediaItem = {
  id: "r_jan_viral",
  page_id: "p1",
  media_product_type: "REELS",
  posted_at: "2026-01-05T12:00:00Z",
  permalink: null,
  caption: null,
  first_seen_at: "",
};
const lateViralSnaps: MediaSnapshot[] = [
  { id: 100, media_id: "r_jan_viral", captured_at: "2026-01-30T20:00:00Z", views: 10000, reach: 8000, likes: 500, comments: 20, shares: 50, saved: 100 },
  // 7 months later in Aug 2026, the Jan reel goes viral to 95,000 views!
  { id: 101, media_id: "r_jan_viral", captured_at: "2026-08-15T12:00:00Z", views: 95000, reach: 74000, likes: 5200, comments: 180, shares: 900, saved: 1900 },
];
const janLocked = computeMonthEndSnapshotForPage({
  page: mockPage,
  cycle: getCycleWindowForMonth(2026, 1, 1, "UTC", new Date("2026-08-20T00:00:00Z")),
  dailyRecords: [],
  stories: [],
  reels: [lateViralReel],
  mediaSnapshots: lateViralSnaps,
  followerSnapshots: [],
  lockedAtIso: "2026-02-01T03:15:00Z",
});
assert.equal(
  janLocked.month_end_reel_views,
  10000,
  "Jan locked month-end snapshot must stay frozen at Jan 30 views (10,000) for fair YoY comparison"
);
const augLocked = computeMonthEndSnapshotForPage({
  page: mockPage,
  cycle: getCycleWindowForMonth(2026, 8, 1, "UTC", new Date("2026-09-02T00:00:00Z")),
  dailyRecords: [],
  stories: [],
  reels: [lateViralReel],
  mediaSnapshots: lateViralSnaps,
  followerSnapshots: [],
  lockedAtIso: "2026-09-01T03:15:00Z",
});
assert.equal(
  augLocked.month_end_views_gained,
  85000,
  "August Views Gained must capture the +85,000 late views earned by the January reel in August"
);

// 9. Indian Standard Time (Asia/Kolkata, UTC+5:30) 12:00 AM -> 10:00 PM cutoff & 10:30 PM manager check
const istWin = getDayComplianceWindowUtc("2026-12-25", "Asia/Kolkata", 22);
// 2026-12-25 00:00:00 IST = 2026-12-24T18:30:00.000Z
// 2026-12-25 22:00:00 IST = 2026-12-25T16:30:00.000Z
assert.equal(istWin.start.toISOString(), "2026-12-24T18:30:00.000Z", "IST midnight start");
assert.equal(istWin.cutoff.toISOString(), "2026-12-25T16:30:00.000Z", "IST 10:00 PM cutoff");
assert.equal(
  isDayPastGraceWindow("2026-12-25", "Asia/Kolkata", 0, new Date("2026-12-25T16:29:00Z"), 22),
  false,
  "9:59 PM IST must still be LIVE before 10:00 PM cutoff"
);
assert.equal(
  isDayPastGraceWindow("2026-12-25", "Asia/Kolkata", 0, new Date("2026-12-25T16:30:00Z"), 22),
  true,
  "10:00 PM IST concludes and locks today in time for 10:30 PM manager check"
);
assert.equal(formatHourLabel12h(22), "10:00 PM");
assert.equal(formatHourLabel12h("22:30"), "10:30 PM");
assert.equal(formatHourLabel12h(24), "12:00 AM");

// 10. Exact Calendar Month & Year alignment (28 / 29 leap / 30 / 31 days in IST)
const febLeap = getCycleWindowForMonth(2024, 2, 1, "Asia/Kolkata");
assert.equal(febLeap.startDateKey, "2024-02-01");
assert.equal(febLeap.endDateKey, "2024-02-29");
assert.equal(febLeap.totalDays, 29, "Leap year Feb 2024 must have 29 days");

const febNonLeap = getCycleWindowForMonth(2026, 2, 1, "Asia/Kolkata");
assert.equal(febNonLeap.startDateKey, "2026-02-01");
assert.equal(febNonLeap.endDateKey, "2026-02-28");
assert.equal(febNonLeap.totalDays, 28, "Non-leap Feb 2026 must have 28 days");

const apr = getCycleWindowForMonth(2026, 4, 1, "Asia/Kolkata");
assert.equal(apr.endDateKey, "2026-04-30");
assert.equal(apr.totalDays, 30, "April must have 30 days");

const dec = getCycleWindowForMonth(2026, 12, 1, "Asia/Kolkata");
assert.equal(dec.endDateKey, "2026-12-31");
assert.equal(dec.totalDays, 31, "December must have 31 days");

// 11. Secret redaction & non-reversible token fingerprinting (zero token leaks)
const fakeSuat = "EAA" + "SyntheticTestToken0123456789abcdefghijk";
const fakeIgToken = "IGAAX1234567890abcdefghijklmnopqrstuvwxyz";
const leakyMsg = `GET https://graph.facebook.com/v25.0/me?access_token=${fakeSuat}&client_secret=supersecret123 failed with ${fakeIgToken} and ${enc}`;
const scrubbed = redactSecrets(leakyMsg);
assert.equal(scrubbed.includes(fakeSuat), false, "SUAT token must be redacted");
assert.equal(scrubbed.includes(fakeIgToken), false, "IGAA token must be redacted");
assert.equal(scrubbed.includes("supersecret123"), false, "client_secret must be redacted");
assert.equal(scrubbed.includes(enc), false, "AES ciphertext must be redacted");

const fp = computeTokenFingerprint(fakeSuat);
assert.ok(fp.startsWith("sha256:"), "Token fingerprint must use sha256 prefix");
assert.equal(fp.length, 17, "Token fingerprint must be short non-reversible prefix");
assert.equal(fp.includes("EAA"), false, "Fingerprint must not contain plaintext token chars");

// 12. Hybrid On-Demand daily_live mode (skips 31+d archive reels, refreshes 0-7d hot reels after 15m)
const liveNow = new Date("2026-12-26T12:00:00Z");
const hybridReels: MediaItem[] = [
  { id: "r_hot_stale", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-25T10:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "r_hot_fresh", page_id: "p1", media_product_type: "REELS", posted_at: "2026-12-26T09:00:00Z", permalink: null, caption: null, first_seen_at: "" },
  { id: "r_archive", page_id: "p1", media_product_type: "REELS", posted_at: "2026-10-01T10:00:00Z", permalink: null, caption: null, first_seen_at: "" },
];
const hybridSnaps = new Map<string, number>([
  ["r_hot_stale", liveNow.getTime() - 25 * 60_000], // 25m ago -> due in daily_live (>=15m)
  ["r_hot_fresh", liveNow.getTime() - 5 * 60_000],  // 5m ago -> skipped (<15m)
  ["r_archive", liveNow.getTime() - 48 * 3_600_000], // 48h ago -> skipped in daily_live (maxArchivePerRun=0)
]);
const livePlan = selectReelsForSnapshotSync({
  reels: hybridReels,
  latestSnapTimeByMedia: hybridSnaps,
  now: liveNow,
  timeZone: "Asia/Kolkata",
  maxArchivePerRun: 0,
  hotCooldownMs: 15 * 60_000,
});
assert.equal(livePlan.counts.hot_0_7d, 1, "daily_live must refresh hot reels older than 15m");
assert.equal(livePlan.counts.archive_31d_plus, 0, "daily_live must skip 31+d archive reels for speed");
assert.equal(livePlan.selected[0]?.reel.id, "r_hot_stale");

// 13. Option 1: Reels + Carousels + Photo Posts tracking, non-blocking post target (default 0), & full labels
assert.equal(
  classifyContentKind({ media_product_type: "REELS", media_type: "VIDEO" }),
  "reel"
);
assert.equal(
  classifyContentKind({ media_product_type: "FEED", media_type: "CAROUSEL_ALBUM" }),
  "carousel"
);
assert.equal(
  classifyContentKind({ media_product_type: "FEED", media_type: "IMAGE" }),
  "post"
);
assert.equal(isTrackableFeedMedia({ media_product_type: "STORY" }), false);
assert.equal(isTrackableFeedMedia({ media_product_type: "FEED", media_type: "CAROUSEL_ALBUM" }), true);
assert.equal(getContentKindLabel("reel", true), "Reels");
assert.equal(getContentKindLabel("carousel", false), "Carousel");
assert.equal(getContentKindLabel("post", true), "Posts");
assert.equal(formatPostsCarouselsSummary(1, 2), "1 Carousel · 2 Posts");

// Optional postMin=0 never blocks completion when 15 Stories + 2 Reels met
assert.equal(
  computeDailyStatus({
    storiesCount: 15,
    reelsCount: 2,
    postsCount: 0,
    storyMin: 15,
    reelMin: 2,
    postMin: 0,
    isSyncUnreliable: false,
  }),
  "complete"
);
// Posting only a Carousel counts as partial (activity seen), not missed
assert.equal(
  computeDailyStatus({
    storiesCount: 0,
    reelsCount: 0,
    postsCount: 1,
    storyMin: 15,
    reelMin: 2,
    postMin: 0,
    isSyncUnreliable: false,
  }),
  "partial"
);
// Explicit postMin=1 requires at least 1 Post/Carousel to earn complete
assert.equal(
  computeDailyStatus({
    storiesCount: 15,
    reelsCount: 2,
    postsCount: 0,
    storyMin: 15,
    reelMin: 2,
    postMin: 1,
    isSyncUnreliable: false,
  }),
  "partial"
);

// Monthly views combines Reels + Carousels + Posts cleanly while preserving per-format breakdown
const mixedMedia: MediaItem[] = [
  { id: "m_reel", page_id: "p1", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-10T10:00:00Z", permalink: "https://www.instagram.com/reel/abc/", caption: null, first_seen_at: "" },
  { id: "m_carousel", page_id: "p1", media_product_type: "FEED", media_type: "CAROUSEL_ALBUM", posted_at: "2026-12-12T10:00:00Z", permalink: "https://www.instagram.com/p/def/", caption: null, first_seen_at: "" },
  { id: "m_post", page_id: "p1", media_product_type: "FEED", media_type: "IMAGE", posted_at: "2026-12-14T10:00:00Z", permalink: "https://www.instagram.com/p/ghi/", caption: null, first_seen_at: "" },
];
const mixedSnaps: MediaSnapshot[] = [
  { id: 901, media_id: "m_reel", captured_at: "2026-12-20T10:00:00Z", views: 5000, reach: 4000, likes: 200, comments: 10, shares: 30, saved: 50 },
  { id: 902, media_id: "m_carousel", captured_at: "2026-12-20T10:00:00Z", views: 2500, reach: 1900, likes: 120, comments: 6, shares: 12, saved: 40 },
  { id: 903, media_id: "m_post", captured_at: "2026-12-20T10:00:00Z", views: 1000, reach: 800, likes: 50, comments: 2, shares: 5, saved: 10 },
];
const mixedMonthly = computeMonthlyReelViews({
  reels: mixedMedia,
  snapshots: mixedSnaps,
  cycle: dec,
});
assert.equal(mixedMonthly.cycleReelViews, 8500, "Monthly views must combine Reels + Carousels + Posts");
assert.equal(mixedMonthly.cycleReelOnlyViews, 5000);
assert.equal(mixedMonthly.cycleFeedPostViews, 3500);
assert.equal(mixedMonthly.reelsPublishedInCycle, 1);
assert.equal(mixedMonthly.carouselsPublishedInCycle, 1);
assert.equal(mixedMonthly.postsPublishedInCycle, 1);

const mixedSyncPlan = selectReelsForSnapshotSync({
  reels: mixedMedia,
  latestSnapTimeByMedia: new Map(),
  now: new Date("2026-12-15T12:00:00Z"),
  timeZone: "Asia/Kolkata",
});
assert.equal(mixedSyncPlan.selected.length, 3, "Sync scheduler must snapshot Reels, Carousels, and Posts");

// 14. WhatsApp / Team Behind Report formatters (full words, zero secrets)
const dailyReport = buildDailyBehindReport({
  dateKey: "2026-12-27",
  timezone: "Asia/Kolkata",
  cutoffLabel: "10:00 PM",
  rows: [
    {
      city_name: "ClubX Mumbai",
      username: "clubx.mumbai",
      owner_label: "Rahul",
      stories_count: 11,
      story_min: 15,
      reels_count: 1,
      reel_min: 2,
      stories_short: 4,
      reels_short: 1,
      status: "partial",
    },
    {
      city_name: "ClubX Delhi",
      username: "clubx.delhi",
      owner_label: "Priya",
      stories_count: 15,
      story_min: 15,
      reels_count: 2,
      reel_min: 2,
      stories_short: 0,
      reels_short: 0,
      status: "complete",
    },
  ],
});
assert.ok(dailyReport.includes("ClubX Tracker — Daily Check"));
assert.ok(dailyReport.includes("1/2 pages met target"));
assert.ok(dailyReport.includes("Short 4 Stories, 1 Reel"));
assert.equal(dailyReport.includes("ClubX Delhi"), false, "Complete pages must not appear in Behind list");

const weeklyReport = buildWeeklyBehindReport({
  startDateKey: "2026-12-21",
  endDateKey: "2026-12-27",
  fleetRatePct: 62.5,
  rows: [
    {
      city_name: "ClubX Mumbai",
      username: "clubx.mumbai",
      owner_label: "Rahul",
      completion_pct: 57.1,
      days_complete: 4,
      countable_days: 7,
      days_missed: 1,
      total_stories: 80,
      total_reels: 10,
    },
  ],
});
assert.ok(weeklyReport.includes("ClubX Tracker — Weekly Check"));
assert.ok(weeklyReport.includes("1 missed day"));
assert.ok(weeklyReport.includes("80 Stories, 10 Reels"));

// 15. Salted scrypt password hashing + verification + log redaction
const pwHashA = hashPassword("ClubX_SuperSecret#2026");
const pwHashB = hashPassword("ClubX_SuperSecret#2026");
assert.ok(pwHashA.startsWith("scrypt:v1:"), "password hash must use scrypt:v1 prefix");
assert.notEqual(pwHashA, pwHashB, "each password hash must use a unique random salt");
assert.equal(verifyPassword("ClubX_SuperSecret#2026", pwHashA), true);
assert.equal(verifyPassword("WrongPassword123", pwHashA), false);
assert.equal(verifyPassword("ClubX_SuperSecret#2026", null), false);
assert.equal(verifyPassword("ClubX_SuperSecret#2026", "plaintext"), false);
assert.ok(
  redactSecrets(`Failed hash=${pwHashA}`).includes("[REDACTED_PASSWORD_HASH]"),
  "scrypt password hashes must be scrubbed by redactSecrets"
);

// 16. Company Live Board daily achievement levels & monthly tiers
assert.equal(
  computeDailyWorkPercent({ storiesCount: 15, storyMin: 15, reelsCount: 2, reelMin: 2 }),
  100
);
assert.equal(
  computeDailyLevel({ storiesCount: 15, storyMin: 15, reelsCount: 2, reelMin: 2 }).level,
  4
);
assert.equal(
  computeDailyLevel({ storiesCount: 12, storyMin: 15, reelsCount: 1, reelMin: 2 }).level,
  3
);
assert.equal(
  computeDailyLevel({ storiesCount: 2, storyMin: 15, reelsCount: 1, reelMin: 2 }).level,
  2
);
assert.equal(
  computeDailyLevel({ storiesCount: 0, storyMin: 15, reelsCount: 0, reelMin: 2 }).level,
  1
);
assert.equal(computeMonthlyLevel({ complianceRate: 94.5, countableDays: 20 }).tier, "S");
assert.equal(computeMonthlyLevel({ complianceRate: 84.0, countableDays: 20 }).tier, "A");
assert.equal(computeMonthlyLevel({ complianceRate: 68.0, countableDays: 20 }).tier, "B");
assert.equal(computeMonthlyLevel({ complianceRate: 40.0, countableDays: 20 }).tier, "C");
assert.equal(computeMonthlyLevel({ complianceRate: null, countableDays: 0 }).tier, "NA");

// 17. Database migrations & Render blueprint deployment integrity checks
const migrationsDir = path.join(process.cwd(), "db", "migrations");
const migFiles = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
assert.equal(migFiles.length, 9, "Expected exactly 9 ordered SQL migrations (0001..0009)");
assert.equal(migFiles[0], "0001_init.sql");
assert.equal(migFiles[migFiles.length - 1], "0009_production_defaults_and_indexes.sql");

const allSql = migFiles
  .map((f) => fs.readFileSync(path.join(migrationsDir, f), "utf8"))
  .join("\n");
for (const table of [
  "profiles",
  "app_config",
  "pages",
  "stories",
  "media",
  "media_snapshots",
  "follower_snapshots",
  "daily_records",
  "monthly_snapshots",
  "sync_logs",
  "token_logs",
  "alerts",
  "audit_logs",
]) {
  assert.ok(
    new RegExp(`ALTER\\s+TABLE\\s+${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i").test(
      allSql
    ),
    `RLS must be enabled on table ${table}`
  );
}
const mig0009 = fs.readFileSync(
  path.join(migrationsDir, "0009_production_defaults_and_indexes.sql"),
  "utf8"
);
assert.ok(mig0009.includes("Asia/Kolkata"), "0009 must align fresh app_config timezone to Asia/Kolkata");
assert.ok(mig0009.includes("uq_profiles_email_lower"), "0009 must enforce case-insensitive Super Admin email uniqueness");
assert.ok(
  mig0009.includes("idx_media_page_product_media_type_posted"),
  "0009 must add composite media index including media_type"
);

const renderYaml = fs.readFileSync(path.join(process.cwd(), "render.yaml"), "utf8");
assert.ok(renderYaml.includes("npm run db:migrate"), "render.yaml must run db:migrate during build");
assert.ok(renderYaml.includes("DATABASE_URL_UNPOOLED"), "render.yaml must include DATABASE_URL_UNPOOLED");
assert.ok(renderYaml.includes("ADMIN_BOOTSTRAP_PASSWORD"), "render.yaml must support ADMIN_BOOTSTRAP_PASSWORD");
assert.ok(renderYaml.includes("healthCheckPath: /api/health"), "render.yaml must configure /api/health");

// 18. Server-side in-memory TTL cache: hit, singleflight coalescing & instant write invalidation
async function verifyMemoryCache() {
  clearAllServerCache();
  let calls = 0;
  const loader = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 15));
    return { v: calls };
  };
  // Singleflight: 3 concurrent calls must trigger loader only ONCE
  const [a, b, c] = await Promise.all([
    cachedQuery("test:key", 5_000, loader),
    cachedQuery("test:key", 5_000, loader),
    cachedQuery("test:key", 5_000, loader),
  ]);
  assert.equal(calls, 1, "Singleflight must coalesce concurrent misses");
  assert.equal(a.v, 1);
  assert.equal(b.v, 1);
  assert.equal(c.v, 1);

  // Warm hit: must return cached value without calling loader
  const warm = await cachedQuery("test:key", 5_000, loader);
  assert.equal(calls, 1);
  assert.equal(warm.v, 1);

  // Instant write invalidation: next call must reload fresh value
  invalidateCachePrefixes("test:");
  const fresh = await cachedQuery("test:key", 5_000, loader);
  assert.equal(calls, 2);
  assert.equal(fresh.v, 2);
  clearAllServerCache();
}

// 19. Unified Daily Resolver: Sat/Sun activity days -> partial (yellow), Mon zero-post closed day -> missed (red),
//     stale incomplete with real reels -> upgraded to partial, pre-onboarding zero-post days -> untracked.
const resolverPage: PageSafe = {
  ...mockPage,
  id: "p_clubx",
  city_name: "Clubbing Cult",
  story_min: 15,
  reel_min: 2,
  created_at: "2026-12-25T13:31:01.000Z", // 2026-12-25 19:01 IST
  updated_at: "2026-12-29T14:58:00.000Z",
};
const resolvedCheck = resolveEffectiveDailyRecords({
  pages: [resolverPage],
  dailyRecords: [
    // Stale incomplete record on Wed 12/23 despite real reels
    {
      id: "dr_23",
      page_id: "p_clubx",
      date: "2026-12-23",
      stories_count: 0,
      reels_count: 5,
      story_min: 15,
      reel_min: 2,
      reel_views_that_day: null,
      status: "incomplete",
      story_ids: [],
      reel_ids: ["r_23_1"],
      locked_at: "2026-12-27T11:45:00Z",
      created_at: "",
      updated_at: "",
    },
  ],
  stories: [
    // Sat 12/26 14:02 IST
    { id: "st_26", page_id: "p_clubx", posted_at: "2026-12-26T08:32:14Z", permalink: null, first_seen_at: "" },
    // Sun 12/27 17:12 IST
    { id: "st_27", page_id: "p_clubx", posted_at: "2026-12-27T11:42:23Z", permalink: null, first_seen_at: "" },
  ],
  media: [
    // Sat 12/26 3 reels
    { id: "r_26_1", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-26T05:53:18Z", permalink: null, caption: null, first_seen_at: "" },
    { id: "r_26_2", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-26T08:27:41Z", permalink: null, caption: null, first_seen_at: "" },
    { id: "r_26_3", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-26T09:44:50Z", permalink: null, caption: null, first_seen_at: "" },
    // Sun 12/27 1 reel
    { id: "r_27_1", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-27T11:40:44Z", permalink: null, caption: null, first_seen_at: "" },
  ],
  snapshots: [],
  startDateKey: "2026-12-22",
  endDateKey: "2026-12-28",
  todayKey: "2026-12-29",
  timeZone: "Asia/Kolkata",
  dailyCutoffHour: 22,
  defaultStoryMin: 15,
  defaultReelMin: 2,
});
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-22"), undefined, "Pre-onboarding zero-post day stays untracked");
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-23")?.status, "partial", "Wed 12/23 with 5 reels must upgrade from incomplete to partial");
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-26")?.status, "partial", "Sat 12/26 with 1 story + 3 reels must be partial (yellow)");
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-26")?.stories_count, 1);
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-26")?.reels_count, 3);
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-27")?.status, "partial", "Sun 12/27 with 1 story + 1 reel must be partial (yellow)");
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-27")?.stories_count, 1);
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-27")?.reels_count, 1);
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-28")?.status, "missed", "Mon 12/28 with 0 stories + 0 reels after onboarding must be missed (red)");
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-28")?.stories_count, 0);
assert.equal(resolvedCheck.byPageDate.get("p_clubx:2026-12-28")?.reels_count, 0);

// 20. 10:00 PM -> 10:30 PM IST Auto-Refresh Window & Hard 10:30 PM Deadline Enforcement
const deadlineWin = getDayComplianceWindowUtc("2026-12-29", "Asia/Kolkata", 22, "22:30");
// 2026-12-29 22:00 IST = 2026-12-29T16:30:00.000Z; 22:30 IST = 2026-12-29T17:00:00.000Z
assert.equal(deadlineWin.autoRefreshStart.toISOString(), "2026-12-29T16:30:00.000Z", "Auto-refresh starts at 10:00 PM IST");
assert.equal(deadlineWin.cutoff.toISOString(), "2026-12-29T17:00:00.000Z", "Hard deadline locks strictly at 10:30 PM IST");

const stateBefore10 = getDailyDeadlineState({
  dateKey: "2026-12-29",
  timeZone: "Asia/Kolkata",
  dailyCutoffHour: 22,
  hardDeadlineTime: "22:30",
  now: new Date("2026-12-29T16:15:00.000Z"), // 9:45 PM IST
});
assert.equal(stateBefore10.phase, "open");
assert.equal(stateBefore10.inAutoRefreshWindow, false);
assert.equal(stateBefore10.cutoffPassed, false);

const stateAt1015 = getDailyDeadlineState({
  dateKey: "2026-12-29",
  timeZone: "Asia/Kolkata",
  dailyCutoffHour: 22,
  hardDeadlineTime: "22:30",
  now: new Date("2026-12-29T16:45:00.000Z"), // 10:15 PM IST
});
assert.equal(stateAt1015.phase, "auto_refresh", "10:15 PM IST must be inside automatic refresh window");
assert.equal(stateAt1015.inAutoRefreshWindow, true);
assert.equal(stateAt1015.cutoffPassed, false);
assert.equal(
  isDayPastGraceWindow("2026-12-29", "Asia/Kolkata", 0, new Date("2026-12-29T16:59:59.000Z"), 22, "22:30"),
  false,
  "10:29:59 PM IST is still accepting posts"
);

const stateAt1030 = getDailyDeadlineState({
  dateKey: "2026-12-29",
  timeZone: "Asia/Kolkata",
  dailyCutoffHour: 22,
  hardDeadlineTime: "22:30",
  now: new Date("2026-12-29T17:00:00.000Z"), // 10:30:00 PM IST
});
assert.equal(stateAt1030.phase, "closed", "10:30:00 PM IST closes the day permanently");
assert.equal(stateAt1030.cutoffPassed, true);
assert.equal(
  isDayPastGraceWindow("2026-12-29", "Asia/Kolkata", 0, new Date("2026-12-29T17:00:00.000Z"), 22, "22:30"),
  true,
  "10:30:00 PM IST triggers final lock"
);

// Verify items posted at 10:25 PM IST ARE counted, while items posted at 10:31 PM IST are strictly REJECTED
const deadlineRejection = resolveEffectiveDailyRecords({
  pages: [resolverPage],
  dailyRecords: [],
  stories: [
    // 10:25 PM IST -> ACCEPTED
    { id: "st_ok", page_id: "p_clubx", posted_at: "2026-12-29T16:55:00.000Z", permalink: null, first_seen_at: "" },
    // 10:31 PM IST -> REJECTED (after 10:30 PM hard deadline)
    { id: "st_late", page_id: "p_clubx", posted_at: "2026-12-29T17:01:00.000Z", permalink: null, first_seen_at: "" },
  ],
  media: [
    // 10:20 PM IST -> ACCEPTED
    { id: "r_ok", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-29T16:50:00.000Z", permalink: null, caption: null, first_seen_at: "" },
    // 10:35 PM IST -> REJECTED
    { id: "r_late", page_id: "p_clubx", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-29T17:05:00.000Z", permalink: null, caption: null, first_seen_at: "" },
  ],
  snapshots: [],
  startDateKey: "2026-12-29",
  endDateKey: "2026-12-29",
  todayKey: "2026-12-29",
  timeZone: "Asia/Kolkata",
  dailyCutoffHour: 22,
  hardDeadlineTime: "22:30",
  defaultStoryMin: 15,
  defaultReelMin: 2,
  includeToday: true,
  cutoffPassedToday: true,
});
const dec29Rec = deadlineRejection.byPageDate.get("p_clubx:2026-12-29");
assert.equal(dec29Rec?.stories_count, 1, "Only pre-10:30 PM story counts; 10:31 PM story rejected");
assert.equal(dec29Rec?.reels_count, 1, "Only pre-10:30 PM reel counts; 10:35 PM reel rejected");
assert.equal(dec29Rec?.status, "partial");

// 21. Exact 3-way All-Format Views & Per-Format Average Isolation (Reels + Carousels + Photo Posts)
const mixCycle = getCycleWindowForMonth(2026, 12, 1, "Asia/Kolkata", new Date("2026-12-31T12:00:00.000Z"));
const mixResult = computeMonthlyReelViews({
  reels: [
    { id: "m_reel1", page_id: "p_mix", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-10T10:00:00.000Z", permalink: null, caption: null, first_seen_at: "" },
    { id: "m_reel2", page_id: "p_mix", media_product_type: "REELS", media_type: "VIDEO", posted_at: "2026-12-11T10:00:00.000Z", permalink: null, caption: null, first_seen_at: "" },
    { id: "m_car1", page_id: "p_mix", media_product_type: "FEED", media_type: "CAROUSEL_ALBUM", posted_at: "2026-12-12T10:00:00.000Z", permalink: null, caption: null, first_seen_at: "" },
    { id: "m_post1", page_id: "p_mix", media_product_type: "FEED", media_type: "IMAGE", posted_at: "2026-12-13T10:00:00.000Z", permalink: null, caption: null, first_seen_at: "" },
  ],
  snapshots: [
    { id: 1, media_id: "m_reel1", captured_at: "2026-12-31T10:00:00.000Z", snapshot_bucket: null, views: 200, reach: 150, likes: 10, comments: 0, shares: 0, saved: 0 },
    { id: 2, media_id: "m_reel2", captured_at: "2026-12-31T10:00:00.000Z", snapshot_bucket: null, views: 400, reach: 300, likes: 20, comments: 0, shares: 0, saved: 0 },
    { id: 3, media_id: "m_car1", captured_at: "2026-12-31T10:00:00.000Z", snapshot_bucket: null, views: 45_000, reach: 36_000, likes: 50, comments: 1, shares: 2, saved: 0 },
    { id: 4, media_id: "m_post1", captured_at: "2026-12-31T10:00:00.000Z", snapshot_bucket: null, views: 800, reach: 500, likes: 15, comments: 0, shares: 0, saved: 1 },
  ],
  cycle: mixCycle,
});
assert.equal(mixResult.cycleReelOnlyViews, 600, "Reel-only views = 200 + 400");
assert.equal(mixResult.cycleCarouselViews, 45_000, "Carousel-only views = 45,000");
assert.equal(mixResult.cycleSinglePostViews, 800, "Single photo post views = 800");
assert.equal(mixResult.cycleFeedPostViews, 45_800, "Feed post views = Carousel + Photo Post");
assert.equal(mixResult.cycleReelViews, 46_400, "Total views = Reels + Carousels + Posts");
assert.equal(mixResult.avgViewsPerReelOnly, 300, "True Reel-only avg (300) NOT distorted by 45k Carousel");
assert.equal(mixResult.avgViewsPerCarousel, 45_000, "Exact Carousel avg");
assert.equal(mixResult.avgViewsPerSinglePost, 800, "Exact Photo Post avg");
assert.equal(mixResult.avgViewsPerReel, 11_600, "All-format item avg = 46,400 / 4");

// 22. Unified Excel-Safe CSV builder (UTF-8 BOM, CRLF, quote escaping, summary row) & Spaced Monthly Fleet Copy Report
const sampleCsv = buildCsvString({
  headers: ["City", "Views", "Note"],
  rows: [
    ["ClubX Pune", 36962, 'Top "Viral"\nReel'],
    ["ClubX Mumbai", 57810, null],
  ],
  summaryRow: ["Fleet Total", 94772, "2 pages"],
});
assert.ok(sampleCsv.startsWith("\uFEFF"), "CSV must start with UTF-8 BOM for Windows Excel");
assert.ok(sampleCsv.includes("\r\n"), "CSV must use CRLF line endings");
assert.ok(sampleCsv.includes('"Top ""Viral"" Reel"'), "CSV must escape quotes and flatten newlines");
assert.ok(sampleCsv.includes('"Fleet Total","94772","2 pages"'), "CSV must append aligned summary row");

const fleetCopy = buildMonthlyFleetReport({
  cycleLabel: "Dec 2026",
  totalViews: 519000,
  reelOnlyViews: 454900,
  carouselViews: 55800,
  singlePostViews: 8300,
  totalPublished: 247,
  totalFollowers: 355,
  fleetWorkPct: 18.4,
  rows: [
    {
      cityName: "Bengaluru",
      username: "clubx.bengaluru",
      ownerLabel: "Vedika",
      totalViews: 241386,
      reelsUploaded: 55,
      carouselsUploaded: 2,
      singlePostsUploaded: 0,
      followersEnd: 88,
      followersGained: 12,
      storiesShared: 14,
      workRatePct: 22.5,
      completionPct: 0,
    },
  ],
});
assert.ok(fleetCopy.includes("ClubX Tracker — Monthly Fleet Report (Dec 2026)"));
assert.ok(fleetCopy.includes("\n\n1. *Bengaluru*"), "City cards must have clean blank-line separation");

verifyMemoryCache().then(() => {
  console.log("ALL CORE ASSERTIONS PASSED (crypto, scrypt passwords, secret redaction, status/incomplete rules, grace window, IST 10:00-10:30 PM auto-refresh & 10:30 PM hard deadline rejection, monthly views across Reels/Carousels/Posts, cumulative curve, tiered round-robin sync, daily/monthly buckets, frozen month-end snapshots, late viral growth, hybrid daily_live sync, full content labels, behind report formatters, Company Board level tiers, SQL migrations + RLS + Render blueprint checks, server TTL/singleflight cache, unified daily resolver, NULL preservation).");
});
