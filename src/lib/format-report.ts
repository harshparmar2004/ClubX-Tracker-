import type { DailyStatus } from "@/lib/db/types";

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
  status: DailyStatus;
}

export interface WeeklyBehindReportRow {
  city_name: string;
  username: string | null;
  owner_label: string;
  completion_pct: number | null;
  days_complete: number;
  countable_days: number;
  days_missed: number;
  total_stories: number;
  total_reels: number;
}

export interface PersonWeeklyDayItem {
  date: string;
  status: DailyStatus;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  posts_count?: number;
  work_pct: number | null;
  reel_links?: string[];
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

/**
 * Formats a WhatsApp / Slack-ready daily follow-up summary listing every page
 * that is behind (`partial`) or has posted nothing (`missed`) for the given date.
 * Uses full words (Stories, Reels) and never exposes sensitive tokens.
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

  for (const r of behind) {
    const meta: string[] = [];
    if (r.username) meta.push(`@${r.username}`);
    if (r.owner_label) meta.push(r.owner_label);
    const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";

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
    const detail =
      r.status === "missed"
        ? `Nothing posted (0/${r.story_min} Stories, 0/${r.reel_min} Reels)`
        : `Short ${shortfalls.join(", ")} (${r.stories_count}/${r.story_min} Stories, ${r.reels_count}/${r.reel_min} Reels)`;

    lines.push(`• *${r.city_name}*${metaStr} — ${detail}`);
  }

  return lines.join("\n");
}

/**
 * Formats a WhatsApp / Slack-ready weekly follow-up summary for pages below 80%
 * compliance or with missed days across the selected 7-day window.
 */
export function buildWeeklyBehindReport(params: {
  startDateKey: string;
  endDateKey: string;
  fleetRatePct: number | null;
  rows: WeeklyBehindReportRow[];
}): string {
  const { startDateKey, endDateKey, fleetRatePct, rows } = params;
  const needsAttention = rows
    .filter(
      (r) =>
        r.days_missed > 0 ||
        (r.completion_pct !== null && r.completion_pct < 80)
    )
    .sort((a, b) => (a.completion_pct ?? -1) - (b.completion_pct ?? -1));

  const rateStr =
    fleetRatePct !== null ? `${fleetRatePct.toFixed(1)}%` : "N/A";
  const lines: string[] = [
    `*ClubX Tracker — Weekly Check (${startDateKey} to ${endDateKey})*`,
    `Fleet 7-Day Compliance: ${rateStr} · ${needsAttention.length}/${rows.length} pages need follow-up`,
  ];

  if (needsAttention.length === 0) {
    lines.push("");
    lines.push(
      rows.length > 0
        ? "All tracked pages are at 80%+ compliance with zero missed days this week!"
        : "No pages in current filter."
    );
    return lines.join("\n");
  }

  lines.push("");
  lines.push(`*Needs Follow-Up (${needsAttention.length}):*`);

  for (const r of needsAttention) {
    const meta: string[] = [];
    if (r.username) meta.push(`@${r.username}`);
    if (r.owner_label) meta.push(r.owner_label);
    const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
    const pctStr =
      r.completion_pct !== null ? `${r.completion_pct.toFixed(1)}%` : "—";
    const missedStr =
      r.days_missed > 0
        ? `, ${r.days_missed} missed ${r.days_missed === 1 ? "day" : "days"}`
        : "";
    lines.push(
      `• *${r.city_name}*${metaStr} — ${pctStr} (${r.days_complete}/${r.countable_days} days met${missedStr} · ${r.total_stories} Stories, ${r.total_reels} Reels)`
    );
  }

  return lines.join("\n");
}

/**
 * Formats a complete, person-specific Weekly Tracking Report for WhatsApp / Slack
 * so HR / managers can share the exact 7-day breakdown (and every missed / short item)
 * when someone asks what they missed or completed.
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

  const pctStr =
    completionPct !== null ? `${completionPct.toFixed(1)}%` : "N/A";

  const lines: string[] = [
    `*ClubX Tracker — Weekly Report: ${cityName}*`,
    `${metaLine}`,
    `Period: ${startDateKey} to ${endDateKey} · Daily Target: ${storyMin} Stories & ${reelMin} ${reelMin === 1 ? "Reel" : "Reels"}`,
    "",
    `*Weekly Summary:*`,
    `• Compliance: ${pctStr} (${daysComplete}/${countableDays} days met · ${daysPartial} partial · ${daysMissed} missed)`,
    `• Stories: ${storiesPosted}/${storiesTarget} (${storiesTarget > 0 ? Math.round((storiesPosted / storiesTarget) * 100) : 0}%)`,
    `• Reels: ${reelsPosted}/${reelsTarget} (${reelsTarget > 0 ? Math.round((reelsPosted / reelsTarget) * 100) : 0}%)`,
  ];

  if (monthlyViews !== null && monthlyViews !== undefined) {
    lines.push(
      `• Monthly Views${monthlyLabel ? ` (${monthlyLabel})` : ""}: ${monthlyViews.toLocaleString("en-US")}`
    );
  }

  lines.push("");
  lines.push(`*Day-by-Day Tracking List (${days.length} days):*`);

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
        ? "Complete"
        : d.status === "partial"
          ? "Partial"
          : d.status === "missed"
            ? "Missed"
            : "Incomplete";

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

    const pctPart = d.work_pct !== null ? ` (${d.work_pct}%)` : "";
    lines.push(
      `• *${d.date} (${wd})* — ${statusTag}${pctPart} | ${d.stories_count}/${d.story_min} Stories, ${d.reels_count}/${d.reel_min} Reels | ${gapStr}`
    );
    if (d.reel_links && d.reel_links.length > 0) {
      lines.push(`  Links: ${d.reel_links.join(" , ")}`);
    }
  }

  return lines.join("\n");
}

/**
 * Formats a complete, person-specific Monthly Tracking Report for WhatsApp / Slack
 * summarizing the entire month's execution, views, and every Missed / Partial day.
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
  daysComplete: number;
  daysPartial: number;
  daysMissed: number;
  countableDays: number;
  totalStories: number;
  totalReels: number;
  cycleReelViews: number | null;
  avgViewsPerReel: number | null;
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
    daysComplete,
    daysPartial,
    daysMissed,
    countableDays,
    totalStories,
    totalReels,
    cycleReelViews,
    avgViewsPerReel,
    shortfallDays,
  } = params;

  const metaParts: string[] = [];
  if (username) metaParts.push(`@${username}`);
  if (ownerLabel) metaParts.push(`Handler: ${ownerLabel}`);
  const metaLine = metaParts.length > 0 ? metaParts.join(" · ") : "Unassigned";
  const pctStr =
    completionPct !== null ? `${completionPct.toFixed(1)}%` : "N/A";

  const lines: string[] = [
    `*ClubX Tracker — Monthly Report: ${cityName} (${cycleLabel})*`,
    `${metaLine}`,
    `Cycle: ${startDateKey} to ${endDateKey} · Daily Target: ${storyMin} Stories & ${reelMin} ${reelMin === 1 ? "Reel" : "Reels"}`,
    "",
    `*Monthly Summary:*`,
    `• Compliance: ${pctStr} (${daysComplete}/${countableDays} days met · ${daysPartial} partial · ${daysMissed} missed)`,
    `• Total Stories: ${totalStories.toLocaleString("en-US")}`,
    `• Total Reels: ${totalReels.toLocaleString("en-US")}`,
  ];

  if (cycleReelViews !== null) {
    lines.push(
      `• Monthly Views: ${cycleReelViews.toLocaleString("en-US")}${avgViewsPerReel !== null ? ` (${avgViewsPerReel.toLocaleString("en-US")}/reel)` : ""}`
    );
  }

  lines.push("");
  if (shortfallDays.length === 0) {
    lines.push("Zero missed or partial days recorded in this month!");
  } else {
    lines.push(`*Missed & Partial Days (${shortfallDays.length}):*`);
    for (const s of shortfallDays) {
      const gaps: string[] = [];
      if (s.stories_short > 0) gaps.push(`-${s.stories_short} Stories`);
      if (s.reels_short > 0) gaps.push(`-${s.reels_short} Reels`);
      const tag = s.status === "missed" ? "Missed" : "Partial";
      lines.push(
        `• *${s.date}* — ${tag} | ${s.stories_count}/${s.story_min} Stories, ${s.reels_count}/${s.reel_min} Reels${gaps.length > 0 ? ` (Short: ${gaps.join(", ")})` : ""}`
      );
    }
  }

  return lines.join("\n");
}
