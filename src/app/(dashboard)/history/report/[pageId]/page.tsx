"use client";

import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileDown,
} from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip } from "@/components/ui/StatusChip";
import { fetchJsonCached, getCachedJson } from "@/lib/cache/client-cache";
import type { DailyRecord, DailyStatus, PageSafe } from "@/lib/db/types";
import { copyTextToClipboard } from "@/lib/export/clipboard";
import { downloadCsv } from "@/lib/export/csv";
import { formatCompact, formatNumber, formatPct } from "@/lib/format";
import { buildPersonMonthlyReport } from "@/lib/format-report";
import type { PageCycleMetrics } from "@/lib/metrics/analytics";
import { exportCityExecutivePdf } from "@/lib/pdf/executive-pdf";

interface ReportData {
  page: PageSafe;
  timezone: string;
  cycle: {
    label: string;
    year: number;
    month: number;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
  };
  previousCycleLabel: string;
  metrics: PageCycleMetrics;
  previousMetrics: PageCycleMetrics;
  calendarDates: string[];
  records: DailyRecord[];
  shortfallDays: Array<{
    date: string;
    status: DailyStatus;
    stories_count: number;
    story_min: number;
    stories_short: number;
    reels_count: number;
    reel_min: number;
    reels_short: number;
  }>;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const CELL_COLORS: Record<DailyStatus, string> = {
  complete:
    "glow-border glow-success border border-success-border bg-success-soft text-success",
  partial:
    "glow-border glow-warning border border-warning-border bg-warning-soft text-warning",
  missed:
    "glow-border glow-danger border border-danger-border bg-danger-soft text-danger",
  incomplete:
    "glow-border glow-incomplete border border-incomplete-border bg-incomplete-soft text-incomplete",
};

function DeltaBadge({
  current,
  previous,
  suffix = "",
}: {
  current: number | null;
  previous: number | null;
  suffix?: string;
}) {
  if (current === null || previous === null) {
    return <span className="text-xs text-fg-subtle">No prior data</span>;
  }
  const diff = Math.round((current - previous) * 10) / 10;
  if (diff === 0) {
    return <span className="text-xs text-fg-muted">Unchanged</span>;
  }
  const positive = diff > 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${
        positive ? "text-success" : "text-danger"
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3.5 w-3.5" />
      ) : (
        <ArrowDownRight className="h-3.5 w-3.5" />
      )}
      {positive ? "+" : ""}
      {formatNumber(diff)}
      {suffix}
    </span>
  );
}

function PageReportInner() {
  const params = useParams<{ pageId: string }>();
  const searchParams = useSearchParams();
  const now = new Date();
  const [year, setYear] = useState(
    Number(searchParams.get("year") || now.getFullYear())
  );
  const [month, setMonth] = useState(
    Number(searchParams.get("month") || now.getMonth() + 1)
  );
  const initialUrl = `/api/history/report?pageId=${encodeURIComponent(params.pageId)}&year=${year}&month=${month}`;
  const [data, setData] = useState<ReportData | null>(() =>
    getCachedJson<ReportData>(initialUrl)
  );
  const [error, setError] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    let active = true;
    const url = `/api/history/report?pageId=${encodeURIComponent(params.pageId)}&year=${year}&month=${month}`;
    const cached = getCachedJson<ReportData>(url);
    if (cached) setData(cached);
    fetchJsonCached<ReportData>(url, { staleMs: 30_000 })
      .then((d) => {
        if (!active) return;
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (!active) return;
        if (e instanceof Error && e.message.includes("401")) {
          window.location.href = "/login";
          return;
        }
        setError(e instanceof Error ? e.message : "Report not found");
      });
    return () => {
      active = false;
    };
  }, [params.pageId, year, month]);

  const computeMonthlyWorkPct = (recs: DailyRecord[], fallback: number | null) => {
    const valid = recs.filter((r) => r.status !== "incomplete");
    if (valid.length === 0) return fallback;
    const done = valid.reduce(
      (s, r) =>
        s + Math.min(r.stories_count, r.story_min) + Math.min(r.reels_count, r.reel_min),
      0
    );
    const target = valid.reduce((s, r) => s + r.story_min + r.reel_min, 0);
    return target > 0 ? Math.round((done / target) * 1000) / 10 : fallback;
  };

  const handleCopyMonthlyReport = async () => {
    if (!data) return;
    const workPct = computeMonthlyWorkPct(data.records, data.metrics.completionPct);
    const text = buildPersonMonthlyReport({
      cityName: data.page.city_name,
      username: data.page.username,
      ownerLabel: data.page.owner_label || "Unassigned",
      cycleLabel: data.cycle.label,
      startDateKey: data.cycle.startDateKey,
      endDateKey: data.cycle.endDateKey,
      storyMin: data.metrics.storyMin,
      reelMin: data.metrics.reelMin,
      completionPct: data.metrics.completionPct,
      workRatePct: workPct,
      daysComplete: data.metrics.daysComplete,
      daysPartial: data.metrics.daysPartial,
      daysMissed: data.metrics.daysMissed,
      countableDays: data.metrics.countableDays,
      totalStories: data.metrics.totalStories,
      totalReels: data.metrics.reelsPublishedInCycle || data.metrics.totalReels,
      totalCarousels: data.metrics.carouselsPublishedInCycle ?? 0,
      totalSinglePosts: data.metrics.postsPublishedInCycle ?? 0,
      cycleReelViews: data.metrics.cycleReelViews,
      cycleReelOnlyViews: data.metrics.cycleReelOnlyViews,
      cycleCarouselViews: data.metrics.cycleCarouselViews,
      cycleSinglePostViews: data.metrics.cycleSinglePostViews,
      avgViewsPerReel: data.metrics.avgViewsPerReelOnly ?? data.metrics.avgViewsPerReel,
      avgViewsPerItem: data.metrics.avgViewsPerReel,
      shortfallDays: data.shortfallDays,
    });
    const ok = await copyTextToClipboard(
      text,
      `Copied ${data.page.city_name} Monthly Report (${data.cycle.label})`
    );
    if (ok) {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2200);
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      "Date",
      "Weekday",
      "City Page",
      "Handler",
      "Handle",
      "Status",
      "Execution %",
      "Stories",
      "Story Min",
      "Stories Short",
      "Reels",
      "Reel Min",
      "Reels Short",
    ];
    let totStories = 0;
    let totStoryMin = 0;
    let totReels = 0;
    let totReelMin = 0;
    const rows = data.records.map((r) => {
      totStories += r.stories_count;
      totStoryMin += r.story_min;
      totReels += r.reels_count;
      totReelMin += r.reel_min;
      const dt = new Date(`${r.date}T12:00:00Z`);
      const wd = new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        timeZone: "UTC",
      }).format(dt);
      const dayPct = Math.round(
        ((Math.min(r.stories_count, r.story_min) +
          Math.min(r.reels_count, r.reel_min)) /
          Math.max(1, r.story_min + r.reel_min)) *
          100
      );
      return [
        r.date,
        wd,
        data.page.city_name,
        data.page.owner_label || "Unassigned",
        data.page.username ? `@${data.page.username}` : "",
        r.status.toUpperCase(),
        r.status === "incomplete" ? "" : `${dayPct}%`,
        r.stories_count,
        r.story_min,
        Math.max(0, r.story_min - r.stories_count),
        r.reels_count,
        r.reel_min,
        Math.max(0, r.reel_min - r.reels_count),
      ];
    });

    const monthlyExec = computeMonthlyWorkPct(data.records, data.metrics.completionPct);
    const summaryRow = [
      `Monthly Total (${data.cycle.label})`,
      `${data.records.length}d`,
      data.page.city_name,
      data.page.owner_label || "Unassigned",
      data.page.username ? `@${data.page.username}` : "",
      `${data.metrics.daysComplete}/${data.metrics.countableDays} Met`,
      monthlyExec !== null ? `${monthlyExec}%` : "",
      totStories,
      totStoryMin,
      Math.max(0, totStoryMin - totStories),
      totReels,
      totReelMin,
      Math.max(0, totReelMin - totReels),
    ];

    downloadCsv({
      filename: `clubx-tracker-${data.page.city_name.toLowerCase().replace(/\s+/g, "-")}-${year}-${String(month).padStart(2, "0")}.csv`,
      headers,
      rows,
      summaryRow,
      toastMessage: `Exported ${data.page.city_name} Monthly CSV (${data.cycle.label})`,
    });
  };

  const handleExportPdf = async () => {
    if (!data) return;
    setExportingPdf(true);
    await exportCityExecutivePdf(data.page.id, {
      year,
      month,
      includeFullCycleLog: true,
    });
    setExportingPdf(false);
  };

  if (error) {
    return <EmptyState title="Unable to load Page Report" description={error} />;
  }
  if (!data) return <PageSkeleton />;

  const { page, cycle, metrics, previousMetrics, records, shortfallDays } = data;
  const recordMap = new Map(records.map((r) => [r.date, r]));
  const monthlyExecPct = computeMonthlyWorkPct(records, metrics.completionPct);
  const totalReelsAll = metrics.reelsPublishedInCycle || metrics.totalReels;
  const totalCarousels = metrics.carouselsPublishedInCycle ?? 0;
  const totalSinglePosts = metrics.postsPublishedInCycle ?? 0;
  const totalPublishedAll = totalReelsAll + totalCarousels + totalSinglePosts;
  const prevPublishedAll =
    (previousMetrics.reelsPublishedInCycle || previousMetrics.totalReels) +
    (previousMetrics.carouselsPublishedInCycle ?? 0) +
    (previousMetrics.postsPublishedInCycle ?? 0);
  const firstDateWeekday =
    data.calendarDates.length > 0
      ? new Date(`${data.calendarDates[0]}T12:00:00Z`).getUTCDay()
      : 0;
  const chartData = records.map((r) => ({
    date: r.date.slice(5),
    stories: r.stories_count,
    reels: r.reels_count,
  }));
  const hasStoriesChartData = chartData.some((d) => d.stories > 0);
  const hasReelsChartData = chartData.some((d) => d.reels > 0);

  return (
    <div className="space-y-4">
      {/* Header & Export buttons (unified 64px top navbar) */}
      <PageHeaderBar
        leading={
          <Link
            href="/history"
            aria-label="Back to History"
            title="Back to History"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </Link>
        }
        title={`${page.city_name} — Monthly Report`}
        badges={
          <span className="text-xs font-medium text-fg-muted tabular-nums">
            ({cycle.label} · {cycle.startDateKey} to {cycle.endDateKey})
          </span>
        }
        subtitle={
          <>
            <span className="font-medium text-fg">
              {page.owner_label || "Unassigned"}
            </span>
            {page.username ? ` · @${page.username}` : ""}
            <span className="mx-1.5 text-fg-subtle">&middot;</span>
            Target: {metrics.storyMin} Stories &amp; {metrics.reelMin}{" "}
            {metrics.reelMin === 1 ? "Reel" : "Reels"}/day
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {/* 1. Unified Month/Year Selector (exact h-8) */}
            <div className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface-2 px-1 text-xs">
              <select
                value={month}
                aria-label="Month"
                onChange={(e) => setMonth(Number(e.target.value))}
                className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-xs font-semibold text-fg hover:bg-surface-3 focus:outline-none"
              >
                {MONTHS.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <select
                value={year}
                aria-label="Year"
                onChange={(e) => setYear(Number(e.target.value))}
                className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-xs font-semibold tabular-nums text-fg hover:bg-surface-3 focus:outline-none"
              >
                {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map(
                  (y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  )
                )}
              </select>
            </div>

            {/* 2. Unified Split Utility Bar: Copy Report | PDF (exact h-8) */}
            <div className="inline-flex h-8 items-center divide-x divide-border overflow-hidden rounded-lg border border-border-strong bg-surface-2 text-xs">
              <button
                type="button"
                onClick={handleCopyMonthlyReport}
                title={`Copy ${page.owner_label || page.city_name}'s full monthly report & shortfall list for WhatsApp / Slack`}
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
                onClick={handleExportPdf}
                title={`Download Dark-Theme Executive PDF Report for ${page.city_name}`}
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown
                  className={`h-3.5 w-3.5 text-primary-light ${exportingPdf ? "animate-pulse" : ""}`}
                />
                <span>{exportingPdf ? "PDF..." : "PDF"}</span>
              </button>
            </div>

            {/* 3. Primary Export CSV CTA (exact h-8) */}
            <button
              type="button"
              onClick={handleExportCsv}
              className="btn-primary-gradient inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
          </div>
        }
      />

      {/* KPI Cards (All-Format Views & Real Monthly Execution) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Monthly Execution"
          value={formatPct(monthlyExecPct)}
          badge={`${metrics.daysComplete}/${metrics.countableDays} met`}
          subtext={`${metrics.daysPartial} partial · ${metrics.daysMissed} missed${metrics.daysIncomplete > 0 ? ` · ${metrics.daysIncomplete} excl.` : ""}`}
          tone={
            (monthlyExecPct ?? 0) >= 80
              ? "success"
              : (monthlyExecPct ?? 0) > 0
                ? "warning"
                : "default"
          }
        />
        <MetricCard
          label="Total Stories"
          value={formatNumber(metrics.totalStories)}
          subtext={`Daily target ${metrics.storyMin} Stories/day`}
          tone="warning"
        />
        <MetricCard
          label="Content Published"
          value={`${formatNumber(totalPublishedAll)} items`}
          badge={`${totalReelsAll} Reels`}
          subtext={`${totalCarousels} Carousels · ${totalSinglePosts} Photo Posts`}
          tone="default"
        />
        <MetricCard
          label="Monthly Views (All)"
          value={formatCompact(metrics.cycleReelViews)}
          badge={
            metrics.avgViewsPerReel !== null &&
            metrics.avgViewsPerReel !== undefined
              ? `${formatCompact(metrics.avgViewsPerReel)}/item`
              : undefined
          }
          subtext={`Reels ${formatCompact(metrics.cycleReelOnlyViews ?? metrics.cycleReelViews)} · Feed ${formatCompact((metrics.cycleCarouselViews ?? 0) + (metrics.cycleSinglePostViews ?? 0))}`}
          tone="accent"
        />
      </div>

      {metrics.monthlyViewsTarget && (
        <div className="card-surface p-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-fg">
              Monthly Views Target: {formatNumber(metrics.monthlyViewsTarget)}
            </span>
            <span className="font-medium text-primary-light tabular-nums">
              {formatPct(metrics.targetProgressPct)}
              {metrics.projectedCycleViews !== null
                ? ` · Projected ${formatNumber(metrics.projectedCycleViews)}`
                : ""}
            </span>
          </div>
          <ProgressBar
            current={metrics.cycleReelViews ?? 0}
            target={metrics.monthlyViewsTarget}
            tone="accent"
            showFraction={false}
          />
        </div>
      )}

      {/* Calendar + Month-over-Month Comparison */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card-surface p-4 space-y-3">
          <div>
            <h2 className="text-[13px] font-semibold text-fg">
              Daily Compliance Calendar ({cycle.label})
            </h2>
            <p className="text-xs text-fg-muted">
              Green = complete · Amber = partial · Red = missed · Hover any day for full counts
            </p>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((wd) => (
              <div key={wd} className="py-0.5">
                {wd}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: firstDateWeekday }, (_, idx) => (
              <div key={`pad-${idx}`} aria-hidden="true" />
            ))}
            {data.calendarDates.map((dk) => {
              const rec = recordMap.get(dk);
              return (
                <div
                  key={dk}
                  title={
                    rec
                      ? `${dk}: ${rec.status.toUpperCase()} (${rec.stories_count}/${rec.story_min} Stories, ${rec.reels_count}/${rec.reel_min} Reels)`
                      : `${dk}: No tracked record`
                  }
                  className={`flex min-w-0 flex-col items-center justify-center overflow-hidden rounded-lg px-1 py-2 text-xs font-semibold tabular-nums transition-colors duration-150 ${
                    rec
                      ? CELL_COLORS[rec.status]
                      : "border border-border bg-surface-2-dim text-fg-faint"
                  }`}
                >
                  <span className="leading-none">{dk.slice(8)}</span>
                  {rec && (
                    <span className="mt-1 truncate text-[9.5px] font-medium leading-none opacity-90">
                      {rec.stories_count}S·{rec.reels_count}R
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Month-over-month comparison */}
        <div className="card-surface p-4 space-y-4">
          <div>
            <h2 className="text-[13px] font-semibold text-fg">
              Month-over-Month Comparison
            </h2>
            <p className="text-xs text-fg-muted">
              {cycle.label} vs. {data.previousCycleLabel}
            </p>
          </div>
          <div className="divide-y divide-border text-[13px]">
            {[
              {
                label: "Total Views (All Formats)",
                curr: formatCompact(metrics.cycleReelViews),
                prev: formatCompact(previousMetrics.cycleReelViews),
                cNum: metrics.cycleReelViews,
                pNum: previousMetrics.cycleReelViews,
              },
              {
                label: "Reels Views",
                curr: formatCompact(metrics.cycleReelOnlyViews ?? metrics.cycleReelViews),
                prev: formatCompact(previousMetrics.cycleReelOnlyViews ?? previousMetrics.cycleReelViews),
                cNum: metrics.cycleReelOnlyViews ?? metrics.cycleReelViews,
                pNum: previousMetrics.cycleReelOnlyViews ?? previousMetrics.cycleReelViews,
              },
              {
                label: "Carousels & Photo Posts Views",
                curr: formatCompact(
                  (metrics.cycleCarouselViews ?? 0) +
                    (metrics.cycleSinglePostViews ?? 0)
                ),
                prev: formatCompact(
                  (previousMetrics.cycleCarouselViews ?? 0) +
                    (previousMetrics.cycleSinglePostViews ?? 0)
                ),
                cNum:
                  (metrics.cycleCarouselViews ?? 0) +
                  (metrics.cycleSinglePostViews ?? 0),
                pNum:
                  (previousMetrics.cycleCarouselViews ?? 0) +
                  (previousMetrics.cycleSinglePostViews ?? 0),
              },
              {
                label: "Total Published (R / C / P)",
                curr: formatNumber(totalPublishedAll),
                prev: formatNumber(prevPublishedAll),
                cNum: totalPublishedAll,
                pNum: prevPublishedAll,
              },
              {
                label: "Total Stories",
                curr: formatNumber(metrics.totalStories),
                prev: formatNumber(previousMetrics.totalStories),
                cNum: metrics.totalStories,
                pNum: previousMetrics.totalStories,
              },
              {
                label: "Days Target Met",
                curr: `${metrics.daysComplete}/${metrics.countableDays}`,
                prev: `${previousMetrics.daysComplete}/${previousMetrics.countableDays}`,
                cNum: metrics.daysComplete,
                pNum: previousMetrics.daysComplete,
                suffix: "d",
              },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between py-2.5"
              >
                <span className="text-xs text-fg-muted">{item.label}</span>
                <div className="flex items-center gap-4">
                  <span className="text-xs tabular-nums text-fg-subtle">
                    Prev: {item.prev}
                  </span>
                  <span className="w-16 text-right text-[13px] font-semibold tabular-nums text-fg">
                    {item.curr}
                  </span>
                  <div className="w-24 text-right">
                    <DeltaBadge
                      current={item.cNum}
                      previous={item.pNum}
                      suffix={item.suffix}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Daily Publishing Charts (Stories & Reels per day; views tracked monthly) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card-surface p-4">
          <h2 className="text-[13px] font-semibold text-fg">
            Daily Stories Published ({cycle.label})
          </h2>
          <div className="mt-4 h-48">
            {!hasStoriesChartData ? (
              <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                No stories recorded for {cycle.label}.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--chart-grid)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--primary-soft)" }}
                    contentStyle={{
                      backgroundColor: "var(--surface-3)",
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      color: "var(--text)",
                      fontSize: 12,
                      boxShadow: "var(--glow-halo-sm)",
                    }}
                    labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                    itemStyle={{ color: "var(--text-muted)" }}
                  />
                  <Bar
                    dataKey="stories"
                    fill="var(--primary)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="card-surface p-4">
          <h2 className="text-[13px] font-semibold text-fg">
            Daily Reels Published ({cycle.label})
          </h2>
          <div className="mt-4 h-48">
            {!hasReelsChartData ? (
              <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                No reels recorded for {cycle.label}.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--chart-grid)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--primary-soft)" }}
                    contentStyle={{
                      backgroundColor: "var(--surface-3)",
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      color: "var(--text)",
                      fontSize: 12,
                      boxShadow: "var(--glow-halo-sm)",
                    }}
                    labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                    itemStyle={{ color: "var(--text-muted)" }}
                  />
                  <Bar
                    dataKey="reels"
                    fill="var(--primary)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Missed & Partial Shortfall Breakdown */}
      <div className="card-surface overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <h2 className="text-[13px] font-semibold text-fg">
            Missed &amp; Shortfall Dates ({shortfallDays.length})
          </h2>
          <p className="text-xs text-fg-muted">
            Exact story and reel deficit for every non-complete countable day in {cycle.label}
          </p>
        </div>
        {shortfallDays.length === 0 ? (
          <div className="px-6 py-10 text-center text-[13px] text-success">
            Perfect cycle! Zero missed or partial days recorded.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Stories</th>
                  <th className="px-4 py-3">Reels</th>
                  <th className="px-4 py-3">What Was Short</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {shortfallDays.map((s) => (
                  <tr
                    key={s.date}
                    className="transition-colors duration-150 hover:bg-surface-3"
                  >
                    <td className="px-5 py-3 font-medium tabular-nums text-fg">
                      {s.date}
                    </td>
                    <td className="px-4 py-3">
                      <DailyStatusChip status={s.status} />
                    </td>
                    <td className="px-4 py-3 tabular-nums text-fg-muted">
                      {s.stories_count}/{s.story_min}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-fg-muted">
                      {s.reels_count}/{s.reel_min}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-danger">
                      {[
                        s.stories_short > 0
                          ? `Short ${s.stories_short} ${s.stories_short === 1 ? "story" : "stories"}`
                          : null,
                        s.reels_short > 0
                          ? `Short ${s.reels_short} ${s.reels_short === 1 ? "reel" : "reels"}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function PageReportScreen() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PageReportInner />
    </Suspense>
  );
}
