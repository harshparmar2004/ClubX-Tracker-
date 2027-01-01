"use client";

import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileBarChart2,
  FileDown,
  Film,
  Images,
  RefreshCw,
  RotateCcw,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import {
  CopyLinkButton,
  ReelLinkPills,
  type DayReelLinkItem,
} from "@/components/ui/ReelLinkPills";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip } from "@/components/ui/StatusChip";
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientCache,
} from "@/lib/cache/client-cache";
import { copyTextToClipboard } from "@/lib/export/clipboard";
import { downloadCsv } from "@/lib/export/csv";
import { buildPersonWeeklyReport } from "@/lib/format-report";
import { exportCityExecutivePdf } from "@/lib/pdf/executive-pdf";
import type {
  DailyStatus,
  PageSafe,
  Story,
  SyncLog,
  TokenLog,
} from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatDateShort,
  formatDateTimeShort,
  formatNumber,
  formatPct,
  formatRelativeTime,
} from "@/lib/format";
import type { ReelWithLatestMetrics } from "@/lib/metrics/analytics";
import { formatPostsCarouselsSummary } from "@/lib/metrics/media";
import { addDaysToDateKey } from "@/lib/metrics/timezone";

interface WeeklyDayRow {
  date: string;
  is_today: boolean;
  status: DailyStatus;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  work_pct: number | null;
  reel_views: number | null;
  locked_at: string | null;
  reels: DayReelLinkItem[];
  posts?: DayReelLinkItem[];
}

interface PageWeeklyReportResponse {
  page: PageSafe & {
    token_days_left: number | null;
    effective_story_min: number;
    effective_reel_min: number;
  };
  today: {
    date: string;
    storiesCount: number;
    reelsCount: number;
    storyMin: number;
    reelMin: number;
    reelViewsThatDay: number | null;
    status: DailyStatus;
  };
  week: {
    startDateKey: string;
    endDateKey: string;
    isCurrentWeek: boolean;
    summary: {
      daysComplete: number;
      daysPartial: number;
      daysMissed: number;
      daysIncomplete: number;
      countableDays: number;
      completionPct: number | null;
      prevCompletionPct: number | null;
      wowDeltaPct: number | null;
      storiesPosted: number;
      storiesTarget: number;
      storiesPct: number;
      storiesHitDays: number;
      reelsPosted: number;
      reelsTarget: number;
      reelsPct: number;
      reelsHitDays: number;
      weeklyReelViews: number | null;
      avgViewsPerReel: number | null;
      weeklyReelsCount: number;
      weeklyFollowersGained: number | null;
    };
    days: WeeklyDayRow[];
    reels: ReelWithLatestMetrics[];
    stories: Story[];
  };
  monthly?: {
    label: string;
    startDateKey: string;
    endDateKey: string;
    totalViews: number | null;
    reelsPublished: number;
    avgViewsPerReel: number | null;
    monthlyViewsTarget: number | null;
    targetProgressPct: number | null;
    projectedViews: number | null;
  };
  syncLogs: SyncLog[];
  tokenLogs: TokenLog[];
  todayKey: string;
  timezone: string;
  isAdmin: boolean;
}

function formatDayChip(dateKey: string, isToday: boolean) {
  const d = new Date(`${dateKey}T12:00:00Z`);
  const wd = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(d);
  return {
    day: isToday ? "Today" : wd,
    shortDate: `${d.getUTCMonth() + 1}/${dateKey.slice(8)}`,
    axisLabel: isToday
      ? `Today`
      : `${wd} ${d.getUTCMonth() + 1}/${dateKey.slice(8)}`,
  };
}

function dayCardTheme(status: DailyStatus, isEmpty = false, isToday = false) {
  const todayGlow = "glow-border glow-3 glow-hover";
  if (status === "complete") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-success glow-hover"} border-success-border bg-success-soft`,
      pct: "text-success",
      sub: "text-fg",
    };
  }
  if (status === "partial") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-warning glow-hover"} border-warning-border bg-warning-soft`,
      pct: "text-warning",
      sub: "text-fg",
    };
  }
  if (status === "missed") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-danger glow-hover"} border-danger-border bg-danger-soft`,
      pct: "text-danger",
      sub: "text-fg",
    };
  }
  if (isEmpty) {
    return {
      card: isToday
        ? `${todayGlow} border-border bg-surface-2`
        : "border-border bg-surface-2",
      pct: "text-fg-faint",
      sub: "text-fg-subtle",
    };
  }
  return {
    card: `${isToday ? todayGlow : "glow-border glow-incomplete glow-hover"} border-incomplete-border bg-incomplete-soft`,
    pct: "text-incomplete",
    sub: "text-fg-muted",
  };
}

export default function PageWeeklyReportScreen() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const id = params.id;
  const initialEndDate = searchParams.get("endDate") || "";

  const [endDate, setEndDate] = useState<string>(initialEndDate);
  const initialUrl = `/api/pages/${id}${initialEndDate ? `?endDate=${encodeURIComponent(initialEndDate)}` : ""}`;
  const [data, setData] = useState<PageWeeklyReportResponse | null>(() =>
    getCachedJson<PageWeeklyReportResponse>(initialUrl)
  );
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [backfillingDate, setBackfillingDate] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [section, setSection] = useState<"days" | "reels" | "stories" | "logs">(
    "days"
  );
  const loadSeqRef = useRef(0);

  const load = useCallback(
    async (targetEndDate?: string, force = false) => {
      const seq = ++loadSeqRef.current;
      try {
        const effEnd = targetEndDate ?? endDate;
        const qs = effEnd ? `?endDate=${encodeURIComponent(effEnd)}` : "";
        const url = `/api/pages/${id}${qs}`;
        if (!force) {
          const cached = getCachedJson<PageWeeklyReportResponse>(url);
          if (cached) setData(cached);
        }
        const fresh = await fetchJsonCached<PageWeeklyReportResponse>(url, {
          force,
          staleMs: 25_000,
        });
        if (seq !== loadSeqRef.current) return;
        setData(fresh);
        setError(null);
      } catch (e) {
        if (e instanceof Error && e.message.includes("401")) {
          window.location.href = "/login";
          return;
        }
        if (seq === loadSeqRef.current) {
          setError(e instanceof Error ? e.message : "Failed to load");
        }
      }
    },
    [id, endDate]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleSyncNow = async () => {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/pages/${id}/sync`, { method: "POST" });
      const d = await res.json();
      setBanner(
        d.ok
          ? `Synced ${d.storiesSeen} live stories (${d.storiesNew} new) and ${d.reelsSnapshotted} reel insight snapshot(s).`
          : `Sync failed: ${d.error}`
      );
      invalidateClientCache();
      await load(undefined, true);
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyWeeklyReport = async () => {
    if (!data) return;
    const { page, week, monthly } = data;
    const text = buildPersonWeeklyReport({
      cityName: page.city_name,
      username: page.username,
      ownerLabel: page.owner_label || "Unassigned",
      startDateKey: week.startDateKey,
      endDateKey: week.endDateKey,
      storyMin: page.effective_story_min,
      reelMin: page.effective_reel_min,
      completionPct: week.summary.completionPct,
      daysComplete: week.summary.daysComplete,
      daysPartial: week.summary.daysPartial,
      daysMissed: week.summary.daysMissed,
      countableDays: week.summary.countableDays,
      storiesPosted: week.summary.storiesPosted,
      storiesTarget: week.summary.storiesTarget,
      reelsPosted: week.summary.reelsPosted,
      reelsTarget: week.summary.reelsTarget,
      monthlyLabel: monthly?.label,
      monthlyViews: monthly?.totalViews ?? null,
      days: week.days.map((d) => ({
        date: d.date,
        status: d.status,
        stories_count: d.stories_count,
        story_min: d.story_min,
        reels_count: d.reels_count,
        reel_min: d.reel_min,
        posts_count: d.posts_count,
        carousels_count: d.carousels_count,
        single_posts_count: d.single_posts_count,
        work_pct: d.work_pct,
        reel_links: d.reels
          .map((r) => r.permalink)
          .filter((u): u is string => Boolean(u)),
        post_links: (d.posts ?? [])
          .map((p) => p.permalink)
          .filter((u): u is string => Boolean(u)),
      })),
    });
    const ok = await copyTextToClipboard(
      text,
      `Copied ${page.city_name} Weekly Report`
    );
    if (ok) {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2200);
    }
  };

  const handleBackfill = async (date: string) => {
    setBackfillingDate(date);
    setBanner(null);
    try {
      const res = await fetch("/api/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageId: id, date }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Backfill failed");
      setBanner(d.note || `Backfilled ${date}.`);
      invalidateClientCache();
      await load(undefined, true);
    } catch (e) {
      setBanner(e instanceof Error ? e.message : "Backfill error");
    } finally {
      setBackfillingDate(null);
    }
  };

  const handleExportWeeklyCsv = () => {
    if (!data) return;
    const { page, week } = data;
    const maxReels = Math.max(2, ...week.days.map((d) => d.reels.length));
    const maxPosts = Math.max(1, ...week.days.map((d) => d.posts?.length ?? 0));
    const reelHeaders = Array.from(
      { length: maxReels },
      (_, i) => `Reel ${i + 1} Link`
    );
    const postHeaders = Array.from(
      { length: maxPosts },
      (_, i) => `Feed Post ${i + 1} Link`
    );
    const headers = [
      "Date",
      "City Page",
      "Handle",
      "Handler",
      "Status",
      "Execution %",
      "Stories",
      "Story Min",
      "Stories Short",
      "Reels",
      "Reel Min",
      "Reels Short",
      "Carousels",
      "Photo Posts",
      "Daily Views",
      ...reelHeaders,
      ...postHeaders,
    ];
    let totStories = 0;
    let totStoryMin = 0;
    let totReels = 0;
    let totReelMin = 0;
    let totCar = 0;
    let totPost = 0;
    let totViews = 0;
    const rows = week.days.map((d) => {
      totStories += d.stories_count;
      totStoryMin += d.story_min;
      totReels += d.reels_count;
      totReelMin += d.reel_min;
      totCar += d.carousels_count ?? 0;
      totPost += d.single_posts_count ?? 0;
      totViews += d.reel_views ?? 0;
      const reelLinks = Array.from(
        { length: maxReels },
        (_, i) => d.reels[i]?.permalink ?? ""
      );
      const postLinks = Array.from(
        { length: maxPosts },
        (_, i) => d.posts?.[i]?.permalink ?? ""
      );
      return [
        d.date,
        page.city_name,
        page.username ? `@${page.username}` : "",
        page.owner_label,
        d.status.toUpperCase(),
        d.work_pct !== null ? `${d.work_pct}%` : "",
        d.stories_count,
        d.story_min,
        Math.max(0, d.story_min - d.stories_count),
        d.reels_count,
        d.reel_min,
        Math.max(0, d.reel_min - d.reels_count),
        d.carousels_count ?? 0,
        d.single_posts_count ?? 0,
        d.reel_views ?? "",
        ...reelLinks,
        ...postLinks,
      ];
    });
    const avgWork =
      week.days.filter((d) => d.work_pct !== null).length > 0
        ? Math.round(
            week.days.reduce((s, d) => s + (d.work_pct ?? 0), 0) /
              week.days.filter((d) => d.work_pct !== null).length
          )
        : 0;
    const summaryRow = [
      `7-Day Total (${week.startDateKey} to ${week.endDateKey})`,
      page.city_name,
      page.username ? `@${page.username}` : "",
      page.owner_label,
      `${week.summary.daysComplete}/${week.summary.countableDays} Met`,
      `${avgWork}%`,
      totStories,
      totStoryMin,
      Math.max(0, totStoryMin - totStories),
      totReels,
      totReelMin,
      Math.max(0, totReelMin - totReels),
      totCar,
      totPost,
      totViews || "",
      ...Array.from({ length: maxReels + maxPosts }, () => ""),
    ];
    downloadCsv({
      filename: `clubx-tracker-${page.city_name.toLowerCase().replace(/\s+/g, "-")}-week-${week.startDateKey}-to-${week.endDateKey}.csv`,
      headers,
      rows,
      summaryRow,
      toastMessage: `Exported ${page.city_name} Weekly CSV`,
    });
  };

  if (error) {
    return (
      <EmptyState
        title="Page not found"
        description={error}
        action={
          <Link
            href="/pages"
            className="rounded-lg border border-primary bg-primary-strong px-4 py-2 text-xs font-medium text-on-accent transition-colors duration-150 hover:bg-primary"
          >
            Back to Weekly Tracking
          </Link>
        }
      />
    );
  }
  if (!data) return <PageSkeleton />;

  const { page, today, week, monthly, syncLogs, todayKey, timezone } = data;
  const ws = week.summary;

  const shiftWeek = (deltaDays: number) => {
    const base = endDate || todayKey;
    const next = addDaysToDateKey(base, deltaDays);
    setEndDate(next >= todayKey ? "" : next);
  };

  const chartData = week.days.map((d) => {
    const chip = formatDayChip(d.date, d.is_today);
    return {
      label: chip.axisLabel,
      date: d.date,
      stories: d.stories_count,
      reels: d.reels_count,
      views: d.reel_views ?? 0,
    };
  });

  return (
    <div className="space-y-5">
      {/* 1. Header & Week Switcher (unified 64px top navbar) */}
      <PageHeaderBar
        leading={
          <Link
            href="/pages"
            aria-label="Back to Weekly Tracking"
            title="Back to Weekly Tracking"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </Link>
        }
        title={`${page.city_name} — Weekly Report`}
        badges={
          <span className="text-xs font-medium text-fg-muted tabular-nums">
            ({week.startDateKey} to {week.endDateKey}
            {" · "}
            <span
              className={
                page.status === "active"
                  ? "text-success"
                  : page.status === "error"
                    ? "text-danger"
                    : "text-warning"
              }
            >
              {page.status === "active"
                ? "Active"
                : page.status === "error"
                  ? "Error"
                  : "Paused"}
            </span>
            {week.isCurrentWeek && (
              <>
                {" · Today: "}
                <span
                  className={
                    today.status === "complete"
                      ? "text-success"
                      : today.status === "partial"
                        ? "text-warning"
                        : today.status === "missed"
                          ? "text-danger"
                          : "text-fg-muted"
                  }
                >
                  {today.status === "complete"
                    ? "Complete"
                    : today.status === "partial"
                      ? "Partial"
                      : today.status === "missed"
                        ? "Missed"
                        : "Pending"}
                </span>
              </>
            )}
            )
          </span>
        }
        subtitle={
          <>
            <span className="font-medium text-fg">
              {page.owner_label || "Unassigned"}
            </span>
            {page.username ? ` · @${page.username}` : ""}
            <span className="mx-1.5 text-fg-subtle">&middot;</span>
            Target: {page.effective_story_min} Stories &amp;{" "}
            {page.effective_reel_min}{" "}
            {page.effective_reel_min === 1 ? "Reel" : "Reels"}/day
            <span className="mx-1.5 text-fg-subtle">&middot;</span>
            Synced {formatRelativeTime(page.last_sync_at)}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {/* 1. Monthly Report button on the left side (exact h-8) */}
            <Link
              href={`/history/report/${page.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong bg-surface-2 px-2.5 text-xs font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
            >
              <FileBarChart2 className="h-3.5 w-3.5 text-primary-light" />
              <span>Monthly Report</span>
            </Link>

            {/* 2. Unified Seamless Week Stepper (exact h-8) */}
            <div className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => shiftWeek(-7)}
                title="Previous 7 days"
                aria-label="Previous 7 days"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <button
                type="button"
                disabled={week.isCurrentWeek}
                onClick={() => setEndDate("")}
                className="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold text-fg transition-colors duration-150 hover:bg-surface-3 hover:text-primary-light disabled:hover:bg-transparent disabled:text-fg-muted whitespace-nowrap"
              >
                {week.isCurrentWeek ? "Current Week" : "This Week"}
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <button
                type="button"
                disabled={week.isCurrentWeek}
                onClick={() => shiftWeek(7)}
                title="Next 7 days"
                aria-label="Next 7 days"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* 3. Unified Split Utility Bar: Copy Report | PDF | Sync (exact h-8) */}
            <div className="inline-flex h-8 items-center divide-x divide-border overflow-hidden rounded-lg border border-border-strong bg-surface-2 text-xs">
              <button
                type="button"
                onClick={handleCopyWeeklyReport}
                title={`Copy ${page.owner_label || page.city_name}'s full 7-day tracking report (every day's count, shortfall & live links) for WhatsApp / Slack`}
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
              >
                {copiedReport ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" />
                    <span className="text-success">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-primary-light" />
                    <span>Copy Report</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={async () => {
                  setExportingPdf(true);
                  await exportCityExecutivePdf(page.id);
                  setExportingPdf(false);
                }}
                title={`Download branded Executive PDF Report for ${page.city_name}`}
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown
                  className={`h-3.5 w-3.5 text-primary-light ${exportingPdf ? "animate-pulse" : ""}`}
                />
                <span>{exportingPdf ? "Building..." : "PDF"}</span>
              </button>
              {data.isAdmin && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={handleSyncNow}
                  title="Sync latest stories, reels & views from Instagram"
                  className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                  />
                  <span>{syncing ? "Syncing..." : "Sync"}</span>
                </button>
              )}
            </div>

            {/* 4. Primary Export CSV CTA (exact h-8) */}
            <button
              type="button"
              onClick={handleExportWeeklyCsv}
              className="btn-primary-gradient inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        }
      />

      {banner && (
        <div className="glow-border glow-2 rounded-lg border border-primary-border bg-primary-soft px-4 py-2.5 text-xs text-fg">
          {banner}
        </div>
      )}

      {/* 2. Strictly Weekly KPI Strip (4 Focused 7-Day Cards) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label="Weekly Compliance"
          value={formatPct(ws.completionPct)}
          badge={
            ws.wowDeltaPct !== null
              ? `${ws.wowDeltaPct >= 0 ? "+" : ""}${ws.wowDeltaPct}%`
              : undefined
          }
          subtext={`${ws.daysComplete} complete · ${ws.daysPartial} partial · ${ws.daysMissed} missed${ws.daysIncomplete > 0 ? ` · ${ws.daysIncomplete} excl.` : ""}`}
          tone={
            (ws.completionPct ?? 0) >= 80
              ? "success"
              : (ws.completionPct ?? 0) >= 50
                ? "warning"
                : "danger"
          }
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Weekly Stories"
          value={`${ws.storiesPosted}/${ws.storiesTarget}`}
          badge={`${ws.storiesPct}%`}
          subtext={`${ws.storiesHitDays}/${ws.countableDays} countable days hit ≥${page.effective_story_min}/d`}
          tone="accent"
          icon={<Images className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Weekly Reels"
          value={`${ws.reelsPosted}/${ws.reelsTarget}`}
          badge={`${ws.reelsPct}%`}
          subtext={`${ws.reelsHitDays}/${ws.countableDays} countable days hit ≥${page.effective_reel_min}/d`}
          tone="accent"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label={`Monthly Views (${monthly?.label ?? "Month"})`}
          value={formatCompact(monthly?.totalViews)}
          badge={
            monthly?.targetProgressPct !== null &&
            monthly?.targetProgressPct !== undefined
              ? `${formatPct(monthly.targetProgressPct)} goal`
              : `${monthly?.reelsPublished ?? 0} reels`
          }
          subtext={
            monthly?.avgViewsPerReel !== null &&
            monthly?.avgViewsPerReel !== undefined
              ? `All ${monthly.reelsPublished} reels in ${monthly.label} · ${formatCompact(monthly.avgViewsPerReel)}/reel`
              : `${monthly?.reelsPublished ?? 0} reels published in ${monthly?.label ?? "month"}`
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. 7-Day Visual Strip (Spaced Daily Update Cards for This Week) */}
      <div className="card-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              7-Day Execution Strip
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              Daily progress and live reel links across {week.startDateKey} –{" "}
              {week.endDateKey}
            </p>
          </div>
          <span className="text-[11px] text-fg-muted">
            Click any <strong className="text-primary-light">Reel</strong>,{" "}
            <strong className="text-info">Carousel</strong>, or{" "}
            <strong className="text-info">Post</strong> link to open live
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
          {week.days.map((d) => {
            const chip = formatDayChip(d.date, d.is_today);
            const postsLabel = formatPostsCarouselsSummary(
              d.carousels_count ?? 0,
              d.single_posts_count ?? 0
            );
            const isEmpty =
              d.work_pct === null &&
              d.stories_count === 0 &&
              d.reels_count === 0 &&
              (d.posts_count ?? 0) === 0;
            const theme = dayCardTheme(d.status, isEmpty, d.is_today);
            const dayLinks = [...(d.reels ?? []), ...(d.posts ?? [])];
            return (
              <div
                key={d.date}
                className={`flex flex-col items-center justify-between rounded-xl border px-2.5 py-3 text-center transition-colors duration-150 ${theme.card}`}
              >
                <div className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-fg-muted">
                  <span className={d.is_today ? "text-primary-light font-bold" : ""}>
                    {chip.day}
                  </span>
                  <span className="tabular-nums opacity-75">
                    {chip.shortDate}
                  </span>
                </div>
                <div
                  className={`mt-1.5 font-display text-lg font-bold tabular-nums leading-none ${theme.pct}`}
                >
                  {d.work_pct !== null ? `${d.work_pct}%` : "—"}
                </div>
                <div
                  className={`mt-1 text-[10.5px] font-medium tabular-nums leading-tight ${theme.sub}`}
                >
                  <div>
                    {d.stories_count}/{d.story_min} Stories
                  </div>
                  <div>
                    {d.reels_count}/{d.reel_min} Reels
                  </div>
                  {postsLabel && (
                    <div className="mt-0.5 text-[10px] font-semibold text-info">
                      +{postsLabel}
                    </div>
                  )}
                </div>
                <div className="mt-1 min-h-[16px]">
                  <ReelLinkPills
                    reels={dayLinks}
                    variant="micro"
                    timezone={timezone}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Weekly 7-Day Charts (Strictly This Week — Clean & Spacious) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card-surface p-4.5">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-fg">
                Daily Stories (This Week)
              </h2>
              <p className="text-[11.5px] text-fg-muted">
                7-day story count vs. {page.effective_story_min}/day minimum target
              </p>
            </div>
            <span className="text-xs font-bold tabular-nums text-primary-light">
              {ws.storiesPosted} total
            </span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                key={`stories-${week.endDateKey}`}
                data={chartData}
                margin={{ top: 20, right: 12, left: -8, bottom: 4 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  interval={0}
                  tick={{ fontSize: 10, fill: "var(--text-muted)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--primary-soft)" }}
                  formatter={(v) => [`${v} stories`, "Stories"]}
                  contentStyle={{
                    backgroundColor: "var(--surface-3)",
                    border: "1px solid var(--border-strong)",
                    borderRadius: 10,
                    color: "var(--text)",
                    fontSize: 11.5,
                    boxShadow: "var(--glow-halo-sm), var(--shadow-popover)",
                  }}
                  itemStyle={{ color: "var(--text)" }}
                  labelStyle={{ color: "var(--text-muted)" }}
                />
                <ReferenceLine
                  y={page.effective_story_min}
                  stroke="var(--warning)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                />
                <Bar
                  dataKey="stories"
                  fill="var(--primary)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="stories"
                    position="top"
                    offset={5}
                    style={{ fontSize: 10.5, fontWeight: 600, fill: "var(--text-muted)" }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-surface p-4.5">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-fg">
                Daily Reels Published (This Week)
              </h2>
              <p className="text-[11.5px] text-fg-muted">
                Reels uploaded each day vs. {page.effective_reel_min}/day minimum target (views tracked monthly)
              </p>
            </div>
            <span className="text-xs font-bold tabular-nums text-success">
              {ws.reelsPosted} reels
            </span>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                key={`reels-${week.endDateKey}`}
                data={chartData}
                margin={{ top: 20, right: 12, left: -8, bottom: 4 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  interval={0}
                  tick={{ fontSize: 10, fill: "var(--text-muted)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--primary-soft)" }}
                  formatter={(v) => [
                    `${v} ${Number(v) === 1 ? "reel" : "reels"}`,
                    "Reels Published",
                  ]}
                  contentStyle={{
                    backgroundColor: "var(--surface-3)",
                    border: "1px solid var(--border-strong)",
                    borderRadius: 10,
                    color: "var(--text)",
                    fontSize: 11.5,
                    boxShadow: "var(--glow-halo-sm), var(--shadow-popover)",
                  }}
                  itemStyle={{ color: "var(--text)" }}
                  labelStyle={{ color: "var(--text-muted)" }}
                />
                <ReferenceLine
                  y={page.effective_reel_min}
                  stroke="var(--warning)"
                  strokeDasharray="4 4"
                  strokeWidth={1.5}
                />
                <Bar
                  dataKey="reels"
                  fill="var(--success)"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="reels"
                    position="top"
                    offset={5}
                    style={{ fontSize: 10.5, fontWeight: 600, fill: "var(--text-muted)" }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 5. Strictly Weekly Breakdown Tabs */}
      <div className="card-surface overflow-hidden">
        <div className="flex items-center gap-1 border-b border-border px-4 pt-3 overflow-x-auto">
          {[
            { id: "days" as const, label: `Weekly Days (${week.days.length})` },
            {
              id: "reels" as const,
              label: `Weekly Reels (${week.reels.length})`,
            },
            {
              id: "stories" as const,
              label: `Weekly Stories (${week.stories.length})`,
            },
            {
              id: "logs" as const,
              label: `Sync Logs (${syncLogs.length})`,
            },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`border-b-2 px-3.5 py-2.5 text-xs font-semibold transition-colors duration-150 whitespace-nowrap ${
                section === t.id
                  ? "border-primary text-primary-light"
                  : "border-transparent text-fg-muted hover:text-fg"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab 1: 7 Weekly Days (newest first) */}
        {section === "days" && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Work %</th>
                  <th className="px-4 py-3">Stories</th>
                  <th className="px-4 py-3">Reels</th>
                  <th className="px-4 py-3">Reel Links (Live)</th>
                  <th className="px-4 py-3">Record</th>
                  {data.isAdmin && (
                    <th className="px-4 py-3 text-right">Action</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...week.days].reverse().map((r) => {
                  const chip = formatDayChip(r.date, r.is_today);
                  return (
                    <tr
                      key={r.date}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      <td className="px-5 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold tabular-nums text-fg">
                            {r.date}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              r.is_today
                                ? "border-primary-border bg-primary-soft text-primary-light"
                                : "border-border bg-surface-2 text-fg-muted"
                            }`}
                          >
                            {chip.day}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <DailyStatusChip status={r.status} />
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums text-fg">
                        {r.work_pct !== null ? `${r.work_pct}%` : "—"}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-fg-muted">
                        {r.stories_count}/{r.story_min}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-fg-muted">
                        {r.reels_count}/{r.reel_min}
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <ReelLinkPills
                          reels={r.reels}
                          variant="column"
                          timezone={timezone}
                        />
                      </td>
                      <td className="px-4 py-3 text-[11px] text-fg-muted whitespace-nowrap">
                        {r.is_today
                          ? "Live today"
                          : r.locked_at
                            ? formatDateTimeShort(r.locked_at, timezone)
                            : "Open"}
                      </td>
                      {data.isAdmin && (
                        <td className="px-4 py-3 text-right">
                          {r.is_today ? (
                            <button
                              type="button"
                              disabled={syncing}
                              onClick={handleSyncNow}
                              className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${syncing ? "animate-spin" : ""}`}
                              />
                              Sync
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={backfillingDate === r.date}
                              onClick={() => handleBackfill(r.date)}
                              className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {backfillingDate === r.date
                                ? "Running..."
                                : "Backfill"}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: Weekly Reels Only */}
        {section === "reels" && (
          <div className="overflow-x-auto">
            {week.reels.length === 0 ? (
              <div className="p-8 text-center text-xs text-fg-muted">
                No reels published during {week.startDateKey} – {week.endDateKey}.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="px-5 py-3">Posted</th>
                    <th className="px-4 py-3">Caption</th>
                    <th className="px-4 py-3">Live Short Link</th>
                    <th className="px-4 py-3 text-right">Views</th>
                    <th className="px-4 py-3 text-right">Reach</th>
                    <th className="px-4 py-3 text-right">Likes</th>
                    <th className="px-4 py-3 text-right">Saved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {week.reels.map((r) => (
                    <tr
                      key={r.id}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      <td className="px-5 py-3 whitespace-nowrap text-fg-muted">
                        {formatDateShort(r.posted_at)}
                      </td>
                      <td className="max-w-xs px-4 py-3 truncate text-fg">
                        {r.caption || "(No caption)"}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {r.permalink ? (
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={r.permalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 font-mono text-[10.5px] font-semibold text-primary-light transition-colors duration-150 hover:bg-primary-strong hover:text-on-accent"
                            >
                              reel/{extractReelShortCode(r.permalink, r.id)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            <CopyLinkButton url={r.permalink} />
                          </div>
                        ) : (
                          <span className="text-fg-faint">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-fg">
                        {formatNumber(r.views)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.reach)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.likes)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.saved)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab 3: Weekly Stories Only */}
        {section === "stories" && (
          <div className="divide-y divide-border">
            {week.stories.length === 0 ? (
              <div className="p-8 text-center text-xs text-fg-muted">
                No archived stories recorded during {week.startDateKey} –{" "}
                {week.endDateKey}.
              </div>
            ) : (
              week.stories.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between px-5 py-2.5 text-xs transition-colors duration-150 hover:bg-surface-3"
                >
                  <div>
                    <span className="font-mono text-fg">{st.id}</span>
                    <span className="ml-3 text-fg-muted">
                      Posted {formatDateTimeShort(st.posted_at, timezone)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-fg-muted">
                    <span>Archived {formatRelativeTime(st.first_seen_at)}</span>
                    {st.permalink && (
                      <a
                        href={st.permalink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-primary-light transition-colors duration-150 hover:text-fg hover:underline"
                      >
                        Link
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Sync Logs */}
        {section === "logs" && (
          <div className="divide-y divide-border">
            {syncLogs.map((l) => (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs transition-colors duration-150 hover:bg-surface-3"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`rounded-full border px-2 py-0.5 font-medium ${
                      l.ok
                        ? "border-success-border bg-success-soft text-success"
                        : "border-danger-border bg-danger-soft text-danger"
                    }`}
                  >
                    {l.ok ? "OK" : "Failed"}
                  </span>
                  <span className="font-mono text-fg">{l.job}</span>
                  <span className="text-fg-muted">
                    {l.items_fetched} items
                  </span>
                </div>
                <div className="text-fg-subtle">
                  {formatDateTimeShort(l.started_at, timezone)}
                </div>
                {l.error && (
                  <div className="w-full text-danger">{l.error}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
