import type { DailyStatus } from "@/lib/db/types";

const DIVIDER = "────────────────────────";

export interface DailyBehindReportRow {
  city_name: string;
  username: string | null;
  owner_label: string;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  stories_short: number;
  reels_short: number;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  status: DailyStatus;
}

export interface WeeklyBehindReportRow {
  city_name: string;
  username: string | null;
  owner_label: string;
  completion_pct: number | null;
  work_pct?: number | null;
  days_complete: number;
  countable_days: number;
  days_missed: number;
  total_stories: number;
  total_reels: number;
  total_posts?: number;
}

export interface PersonWeeklyDayItem {
  date: string;
  status: DailyStatus;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  work_pct: number | null;
  reel_links?: string[];
  post_links?: string[];
}

export interface PersonMonthlyShortfallItem {
  date: string;
  status: DailyStatus;
  stories_count: number;
  story_min: number;
  stories_short: number;
  reels_count: number;
  reel_min: number;
  reels_short: number;
}

export interface MonthlyFleetRowItem {
  cityName: string;
  username: string | null;
  ownerLabel: string;
  totalViews: number | null;
  reelOnlyViews?: number | null;
  carouselViews?: number | null;
  singlePostViews?: number | null;
  reelsUploaded: number;
  carouselsUploaded?: number;
  singlePostsUploaded?: number;
  followersEnd: number | null;
  followersGained: number | null;
  storiesShared: number;
  workRatePct?: number | null;
  completionPct: number | null;
}

function fmtCompactInt(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return Math.round(n).toLocaleString("en-US");
}

function computeRowWorkPct(
  stories: number,
  storyMin: number,
  reels: number,
  reelMin: number
): number {
  const denom = Math.max(1, storyMin + reelMin);
  return Math.round(
    ((Math.min(stories, storyMin) + Math.min(reels, reelMin)) / denom) * 100
  );
}

/**
 * Formats a cleanly spaced WhatsApp / Slack daily follow-up summary listing every page
 * that is behind (`partial`) or has posted nothing (`missed`) for the given date.
 * Uses blank-line separation between entries so nothing blends together on mobile.
 */
export function buildDailyBehindReport(params: {
  dateKey: string;
  timezone: string;
  cutoffLabel?: string;
  rows: DailyBehindReportRow[];
}): string {
  const { dateKey, timezone, cutoffLabel, rows } = params;
  const complete = rows.filter((r) => r.status === "complete");
  const partial = rows.filter((r) => r.status === "partial");
  const missed = rows.filter((r) => r.status === "missed");
  const incomplete = rows.filter((r) => r.status === "incomplete");
  const behind = [...missed, ...partial];

  const tzTag = timezone === "Asia/Kolkata" ? "IST" : timezone;
  const headerParts = [dateKey, tzTag];
  if (cutoffLabel) headerParts.push(`Cutoff ${cutoffLabel}`);

  const lines: string[] = [
    `*ClubX Tracker — Daily Check (${headerParts.join(" · ")})*`,
    `Status: ${complete.length}/${rows.length} pages met target${behind.length > 0 ? ` · ${behind.length} need action` : ""}${incomplete.length > 0 ? ` · ${incomplete.length} sync pending` : ""}`,
    DIVIDER,
  ];

  if (behind.length === 0) {
    lines.push("");
    lines.push(
      rows.length > 0
        ? `All ${complete.length} active pages hit today's Stories & Reels targets!`
        : "No pages in current filter."
    );
    return lines.join("\n");
  }

  lines.push("");
  lines.push(`*Pages Behind (${behind.length}):*`);

  behind.forEach((r, idx) => {
    const meta: string[] = [];
    if (r.username) meta.push(`@${r.username}`);
    if (r.owner_label) meta.push(r.owner_label);
    const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
    const workPct = computeRowWorkPct(
      r.stories_count,
      r.story_min,
      r.reels_count,
      r.reel_min
    );

    const shortfalls: string[] = [];
    if (r.stories_short > 0) {
      shortfalls.push(
        `${r.stories_short} ${r.stories_short === 1 ? "Story" : "Stories"}`
      );
    }
    if (r.reels_short > 0) {
      shortfalls.push(
        `${r.reels_short} ${r.reels_short === 1 ? "Reel" : "Reels"}`
      );
    }

    const statusTag = r.status === "missed" ? "MISSED" : `PARTIAL · ${workPct}%`;
    const detail =
      r.status === "missed"
        ? `Nothing posted (0/${r.story_min} Stories, 0/${r.reel_min} Reels)`
        : `Short ${shortfalls.join(", ")} (${r.stories_count}/${r.story_min} Stories, ${r.reels_count}/${r.reel_min} Reels)`;

    lines.push("");
    lines.push(`${idx + 1}. *${r.city_name}*${metaStr} — [${statusTag}]`);
    lines.push(`   ${detail}`);

    const extras: string[] = [];
    if ((r.carousels_count ?? 0) > 0) {
      extras.push(
        `${r.carousels_count} ${r.carousels_count === 1 ? "Carousel" : "Carousels"}`
      );
    }
    if ((r.single_posts_count ?? 0) > 0) {
      extras.push(
        `${r.single_posts_count} ${r.single_posts_count === 1 ? "Photo Post" : "Photo Posts"}`
      );
    } else if (extras.length === 0 && (r.posts_count ?? 0) > 0) {
      extras.push(
        `${r.posts_count} ${r.posts_count === 1 ? "Feed Post" : "Feed Posts"}`
      );
    }
    if (extras.length > 0) {
      lines.push(`   Feed Posts: +${extras.join(", ")}`);
    }
  });

  return lines.join("\n");
}

/**
 * Formats a cleanly spaced WhatsApp / Slack weekly follow-up summary for pages below 80%
 * compliance or with missed days across the selected 7-day window.
 */
export function buildWeeklyBehindReport(params: {
  startDateKey: string;
  endDateKey: string;
  fleetRatePct: number | null;
  fleetWorkPct?: number | null;
  rows: WeeklyBehindReportRow[];
}): string {
  const { startDateKey, endDateKey, fleetRatePct, fleetWorkPct, rows } = params;
  const needsAttention = rows
    .filter((r) => {
      const rate = r.work_pct ?? r.completion_pct;
      return r.days_missed > 0 || (rate !== null && rate < 80);
    })
    .sort(
      (a, b) =>
        (a.work_pct ?? a.completion_pct ?? -1) -
        (b.work_pct ?? b.completion_pct ?? -1)
    );

  const primaryRate = fleetWorkPct ?? fleetRatePct;
  const rateStr = primaryRate !== null ? `${primaryRate.toFixed(1)}%` : "N/A";
  const lines: string[] = [
    `*ClubX Tracker — Weekly Check (${startDateKey} to ${endDateKey})*`,
    `Fleet 7-Day Execution: ${rateStr} · ${needsAttention.length}/${rows.length} pages need follow-up`,
    DIVIDER,
  ];

  if (needsAttention.length === 0) {
    lines.push("");
    lines.push(
      rows.length > 0
        ? "All tracked pages are at 80%+ execution with zero missed days this week!"
        : "No pages in current filter."
    );
    return lines.join("\n");
  }

  lines.push("");
  lines.push(`*Needs Follow-Up (${needsAttention.length}):*`);

  needsAttention.forEach((r, idx) => {
    const meta: string[] = [];
    if (r.username) meta.push(`@${r.username}`);
    if (r.owner_label) meta.push(r.owner_label);
    const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
    const effectivePct = r.work_pct ?? r.completion_pct;
    const pctStr = effectivePct !== null ? `${effectivePct.toFixed(1)}%` : "—";
    const missedStr =
      r.days_missed > 0
        ? `, ${r.days_missed} missed ${r.days_missed === 1 ? "day" : "days"}`
        : "";
    const postsStr =
      (r.total_posts ?? 0) > 0
        ? `, ${r.total_posts} ${r.total_posts === 1 ? "Post/Carousel" : "Posts/Carousels"}`
        : "";

    lines.push("");
    lines.push(`${idx + 1}. *${r.city_name}*${metaStr} — *${pctStr}*`);
    lines.push(
      `   Days: ${r.days_complete}/${r.countable_days} days met${missedStr}`
    );
    lines.push(
      `   Output: ${r.total_stories} Stories, ${r.total_reels} Reels${postsStr}`
    );
  });

  return lines.join("\n");
}

/**
 * Formats a complete, person-specific Weekly Tracking Report for WhatsApp / Slack
 * with crisp blank-line spacing between days and clean clickable live URLs.
 */
export function buildPersonWeeklyReport(params: {
  cityName: string;
  username: string | null;
  ownerLabel: string;
  startDateKey: string;
  endDateKey: string;
  storyMin: number;
  reelMin: number;
  completionPct: number | null;
  workPct?: number | null;
  daysComplete: number;
  daysPartial: number;
  daysMissed: number;
  countableDays: number;
  storiesPosted: number;
  storiesTarget: number;
  reelsPosted: number;
  reelsTarget: number;
  monthlyLabel?: string;
  monthlyViews?: number | null;
  days: PersonWeeklyDayItem[];
}): string {
  const {
    cityName,
    username,
    ownerLabel,
    startDateKey,
    endDateKey,
    storyMin,
    reelMin,
    completionPct,
    workPct,
    daysComplete,
    daysPartial,
    daysMissed,
    countableDays,
    storiesPosted,
    storiesTarget,
    reelsPosted,
    reelsTarget,
    monthlyLabel,
    monthlyViews,
    days,
  } = params;

  const metaParts: string[] = [];
  if (username) metaParts.push(`@${username}`);
  if (ownerLabel) metaParts.push(`Handler: ${ownerLabel}`);
  const metaLine = metaParts.length > 0 ? metaParts.join(" · ") : "Unassigned";

  const derivedWorkPct =
    workPct ??
    (() => {
      const valid = days.filter((d) => d.work_pct !== null);
      if (valid.length === 0) return completionPct;
      return (
        Math.round(
          (valid.reduce((s, d) => s + (d.work_pct ?? 0), 0) / valid.length) *
            10
        ) / 10
      );
    })();

  const workStr =
    derivedWorkPct !== null && derivedWorkPct !== undefined
      ? `${derivedWorkPct.toFixed(1)}%`
      : "N/A";
  const strictStr =
    completionPct !== null ? `${completionPct.toFixed(1)}%` : "N/A";

  const lines: string[] = [
    `*ClubX Tracker — Weekly Report: ${cityName}*`,
    `${metaLine}`,
    `Period: ${startDateKey} to ${endDateKey}`,
    `Daily Target: ${storyMin} Stories & ${reelMin} ${reelMin === 1 ? "Reel" : "Reels"} (10:30 PM IST cutoff)`,
    DIVIDER,
    "",
    `*Weekly Summary*`,
    `• Execution Rate: ${workStr} (Full Target Days: ${daysComplete}/${countableDays} · ${strictStr})`,
    `• Day Breakdown: ${daysComplete} complete · ${daysPartial} partial · ${daysMissed} missed`,
    `• Stories: ${storiesPosted}/${storiesTarget} (${storiesTarget > 0 ? Math.round((storiesPosted / storiesTarget) * 100) : 0}%)`,
    `• Reels: ${reelsPosted}/${reelsTarget} (${reelsTarget > 0 ? Math.round((reelsPosted / reelsTarget) * 100) : 0}%)`,
  ];

  if (monthlyViews !== null && monthlyViews !== undefined) {
    lines.push(
      `• Monthly Views${monthlyLabel ? ` (${monthlyLabel})` : ""}: ${monthlyViews.toLocaleString("en-US")}`
    );
  }

  lines.push("");
  lines.push(DIVIDER);
  lines.push(`*Day-by-Day Tracking Log (${days.length} days)*`);

  for (const d of days) {
    const dt = new Date(`${d.date}T12:00:00Z`);
    const wd = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      timeZone: "UTC",
    }).format(dt);
    const shortStories = Math.max(0, d.story_min - d.stories_count);
    const shortReels = Math.max(0, d.reel_min - d.reels_count);

    const statusTag =
      d.status === "complete"
        ? "COMPLETE"
        : d.status === "partial"
          ? "PARTIAL"
          : d.status === "missed"
            ? "MISSED"
            : "INCOMPLETE";

    const shortfalls: string[] = [];
    if (shortStories > 0) {
      shortfalls.push(
        `-${shortStories} ${shortStories === 1 ? "Story" : "Stories"}`
      );
    }
    if (shortReels > 0) {
      shortfalls.push(`-${shortReels} ${shortReels === 1 ? "Reel" : "Reels"}`);
    }

    const gapStr =
      d.status === "complete"
        ? "Target Met"
        : d.status === "incomplete"
          ? "Sync Pending"
          : shortfalls.length > 0
            ? `Short: ${shortfalls.join(", ")}`
            : "Missed";

    const pctPart = d.work_pct !== null ? ` · ${d.work_pct}%` : "";
    const extras: string[] = [];
    if ((d.carousels_count ?? 0) > 0) {
      extras.push(`${d.carousels_count} Carousels`);
    }
    if ((d.single_posts_count ?? 0) > 0) {
      extras.push(`${d.single_posts_count} Photo Posts`);
    } else if (extras.length === 0 && (d.posts_count ?? 0) > 0) {
      extras.push(`${d.posts_count} Feed Posts`);
    }

    lines.push("");
    lines.push(`*${d.date} (${wd})* — [${statusTag}${pctPart}]`);
    lines.push(
      `   Stories: ${d.stories_count}/${d.story_min}  |  Reels: ${d.reels_count}/${d.reel_min}${extras.length > 0 ? `  |  +${extras.join(", ")}` : ""}`
    );
    lines.push(`   Result: ${gapStr}`);

    const allLinks = [...(d.reel_links ?? []), ...(d.post_links ?? [])];
    if (allLinks.length > 0) {
      allLinks.forEach((link, i) => {
        lines.push(`   Link ${i + 1}: ${link}`);
      });
    }
  }

  return lines.join("\n");
}

/**
 * Formats a complete, person-specific Monthly Tracking Report for WhatsApp / Slack
 * summarizing All-Format views, real execution %, and cleanly spaced Missed / Partial days.
 */
export function buildPersonMonthlyReport(params: {
  cityName: string;
  username: string | null;
  ownerLabel: string;
  cycleLabel: string;
  startDateKey: string;
  endDateKey: string;
  storyMin: number;
  reelMin: number;
  completionPct: number | null;
  workRatePct?: number | null;
  daysComplete: number;
  daysPartial: number;
  daysMissed: number;
  countableDays: number;
  totalStories: number;
  totalReels: number;
  totalCarousels?: number;
  totalSinglePosts?: number;
  cycleReelViews: number | null;
  cycleReelOnlyViews?: number | null;
  cycleCarouselViews?: number | null;
  cycleSinglePostViews?: number | null;
  avgViewsPerReel: number | null;
  avgViewsPerItem?: number | null;
  followersEnd?: number | null;
  followersGained?: number | null;
  shortfallDays: PersonMonthlyShortfallItem[];
}): string {
  const {
    cityName,
    username,
    ownerLabel,
    cycleLabel,
    startDateKey,
    endDateKey,
    storyMin,
    reelMin,
    completionPct,
    workRatePct,
    daysComplete,
    daysPartial,
    daysMissed,
    countableDays,
    totalStories,
    totalReels,
    totalCarousels = 0,
    totalSinglePosts = 0,
    cycleReelViews,
    cycleReelOnlyViews,
    cycleCarouselViews,
    cycleSinglePostViews,
    avgViewsPerReel,
    avgViewsPerItem,
    followersEnd,
    followersGained,
    shortfallDays,
  } = params;

  const metaParts: string[] = [];
  if (username) metaParts.push(`@${username}`);
  if (ownerLabel) metaParts.push(`Handler: ${ownerLabel}`);
  const metaLine = metaParts.length > 0 ? metaParts.join(" · ") : "Unassigned";
  const execPct = workRatePct ?? completionPct;
  const execStr = execPct !== null && execPct !== undefined ? `${execPct.toFixed(1)}%` : "N/A";
  const totalPublished = totalReels + totalCarousels + totalSinglePosts;

  const lines: string[] = [
    `*ClubX Tracker — Monthly Report: ${cityName} (${cycleLabel})*`,
    `${metaLine}`,
    `Cycle: ${startDateKey} to ${endDateKey}`,
    `Daily Target: ${storyMin} Stories & ${reelMin} ${reelMin === 1 ? "Reel" : "Reels"}`,
    DIVIDER,
    "",
    `*Monthly Summary*`,
    `• Monthly Execution: ${execStr} (${daysComplete}/${countableDays} full target days · ${daysPartial} partial · ${daysMissed} missed)`,
    `• Stories Shared: ${totalStories.toLocaleString("en-US")}`,
    `• Content Published: ${totalPublished.toLocaleString("en-US")} items (${totalReels} Reels${totalCarousels > 0 ? `, ${totalCarousels} Carousels` : ""}${totalSinglePosts > 0 ? `, ${totalSinglePosts} Photo Posts` : ""})`,
  ];

  if (cycleReelViews !== null) {
    const avgVal = avgViewsPerItem ?? avgViewsPerReel;
    lines.push(
      `• Total Views (All Formats): ${cycleReelViews.toLocaleString("en-US")}${avgVal !== null ? ` (${avgVal.toLocaleString("en-US")} avg/item)` : ""}`
    );
    if (
      cycleReelOnlyViews !== null &&
      cycleReelOnlyViews !== undefined &&
      ((cycleCarouselViews ?? 0) > 0 || (cycleSinglePostViews ?? 0) > 0)
    ) {
      lines.push(
        `   ↳ Reels: ${cycleReelOnlyViews.toLocaleString("en-US")} · Carousels: ${(cycleCarouselViews ?? 0).toLocaleString("en-US")} · Photo Posts: ${(cycleSinglePostViews ?? 0).toLocaleString("en-US")}`
      );
    }
  }

  if (followersEnd !== null && followersEnd !== undefined) {
    const deltaStr =
      followersGained !== null && followersGained !== undefined
        ? ` (${followersGained >= 0 ? "+" : ""}${followersGained.toLocaleString("en-US")} net)`
        : "";
    lines.push(`• Followers: ${followersEnd.toLocaleString("en-US")}${deltaStr}`);
  }

  lines.push("");
  lines.push(DIVIDER);

  if (shortfallDays.length === 0) {
    lines.push("Zero missed or partial days recorded in this month!");
  } else {
    lines.push(`*Missed & Partial Days (${shortfallDays.length})*`);
    for (const s of shortfallDays) {
      const gaps: string[] = [];
      if (s.stories_short > 0) gaps.push(`-${s.stories_short} Stories`);
      if (s.reels_short > 0) gaps.push(`-${s.reels_short} Reels`);
      const tag = s.status === "missed" ? "MISSED" : "PARTIAL";
      const dayPct = computeRowWorkPct(
        s.stories_count,
        s.story_min,
        s.reels_count,
        s.reel_min
      );
      lines.push("");
      lines.push(`• *${s.date}* — [${tag} · ${dayPct}%]`);
      lines.push(
        `   Stories: ${s.stories_count}/${s.story_min}  |  Reels: ${s.reels_count}/${s.reel_min}${gaps.length > 0 ? `  |  Short: ${gaps.join(", ")}` : ""}`
      );
    }
  }

  return lines.join("\n");
}

/**
 * Formats a cleanly spaced Fleet Monthly Views & Execution summary for WhatsApp / Slack
 * directly from the Monthly Views screen.
 */
export function buildMonthlyFleetReport(params: {
  cycleLabel: string;
  totalViews: number | null;
  reelOnlyViews: number;
  carouselViews: number;
  singlePostViews: number;
  totalPublished: number;
  totalFollowers: number | null;
  fleetWorkPct: number | null;
  rows: MonthlyFleetRowItem[];
}): string {
  const {
    cycleLabel,
    totalViews,
    reelOnlyViews,
    carouselViews,
    singlePostViews,
    totalPublished,
    totalFollowers,
    fleetWorkPct,
    rows,
  } = params;

  const sorted = [...rows].sort(
    (a, b) => (b.totalViews ?? -1) - (a.totalViews ?? -1)
  );

  const lines: string[] = [
    `*ClubX Tracker — Monthly Fleet Report (${cycleLabel})*`,
    `Active Pages: ${rows.length} · Published: ${totalPublished.toLocaleString("en-US")} items`,
    DIVIDER,
    "",
    `*Fleet Totals*`,
    `• Total Views (All Formats): ${fmtCompactInt(totalViews)}`,
    `   ↳ Reels: ${fmtCompactInt(reelOnlyViews)} · Carousels: ${fmtCompactInt(carouselViews)} · Photo Posts: ${fmtCompactInt(singlePostViews)}`,
    `• Total Followers: ${fmtCompactInt(totalFollowers)}`,
    `• Fleet Execution: ${fleetWorkPct !== null ? `${fleetWorkPct.toFixed(1)}%` : "N/A"}`,
    "",
    DIVIDER,
    `*City Ranking (${sorted.length} pages)*`,
  ];

  sorted.forEach((r, idx) => {
    const meta: string[] = [];
    if (r.username) meta.push(`@${r.username}`);
    if (r.ownerLabel) meta.push(r.ownerLabel);
    const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
    const exec = r.workRatePct ?? r.completionPct;
    const feedCount = (r.carouselsUploaded ?? 0) + (r.singlePostsUploaded ?? 0);

    lines.push("");
    lines.push(
      `${idx + 1}. *${r.cityName}*${metaStr} — *${fmtCompactInt(r.totalViews)} views*`
    );
    lines.push(
      `   Content: ${r.reelsUploaded} Reels${feedCount > 0 ? ` + ${feedCount} Carousels/Posts` : ""}  |  Stories: ${r.storiesShared}`
    );
    lines.push(
      `   Followers: ${fmtCompactInt(r.followersEnd)}  |  Execution: ${exec !== null && exec !== undefined ? `${exec.toFixed(1)}%` : "—"}`
    );
  });

  return lines.join("\n");
}
