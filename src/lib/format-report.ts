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
