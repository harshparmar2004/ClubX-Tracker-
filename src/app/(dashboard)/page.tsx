"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Film,
  Images,
  KeyRound,
  RefreshCw,
  Target,
  TrendingUp,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { emitToast } from "@/components/ui/ToastProvider";
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientCache,
} from "@/lib/cache/client-cache";
import { formatCompact, formatNumber, formatPct } from "@/lib/format";

interface OverviewData {
  todayKey: string;
  timezone: string;
  defaultStoryMin?: number;
  defaultReelMin?: number;
  isAdmin: boolean;
  cycle: {
    label: string;
    year?: number;
    month?: number;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
    isCurrentCycle?: boolean;
  };
  previousCycleLabel: string;
  previousCycleYear?: number;
  previousCycleMonth?: number;
  summary: {
    totalPages: number;
    pagesCompleteToday: number;
    pagesPartialToday: number;
    pagesMissedToday: number;
    pagesIncompleteToday: number;
    pagesActiveToday?: number;
    todayWorkPct?: number;
    totalStoriesToday: number;
    totalStoriesTargetToday: number;
    totalReelsToday: number;
    totalReelsTargetToday: number;
    totalPostsToday?: number;
    totalStoriesMonth: number;
    totalReelsMonth: number;
    totalPostsMonth?: number;
    monthlyReelViews: number | null;
    monthlyReelOnlyViews?: number | null;
    monthlyFeedPostViews?: number | null;
    monthlyViewsGained: number | null;
    avgViewsPerReel: number | null;
    avgViewsPerItem?: number | null;
    viewsMomPct: number | null;
    totalFollowersCurrent?: number | null;
    followersGainedMonth: number | null;
    followerGrowthPct: number | null;
    cycleComplianceRate: number | null;
    cycleWorkPct?: number | null;
    activeAlertsCount: number;
  };
  cycleCompliance: {
    complete: number;
    partial: number;
    missed: number;
    incomplete: number;
    countable: number;
    ratePct: number | null;
  };
  trend30d: Array<{
    date: string;
    label: string;
    stories: number;
    reels: number;
    followersGained: number;
  }>;
  monthlyViewsSeries?: Array<{
    date: string;
    label: string;
    cumulativeViews: number;
    cumulativeReels: number;
  }>;
  topByViews: Array<{
    pageId: string;
    cityName: string;
    username: string | null;
    value: number;
    secondary: number | null;
    reelsMonth: number;
  }>;
  topByFollowers: Array<{
    pageId: string;
    cityName: string;
    username: string | null;
    value: number;
    totalFollowers: number | null;
  }>;
  goalPacing: Array<{
    pageId: string;
    cityName: string;
    currentViews: number;
    target: number;
    pct: number;
    projected: number | null;
  }>;
  topPerformers: Array<{
    pageId: string;
    cityName: string;
    username?: string | null;
    completionPct: number | null;
    daysComplete?: number;
    countableDays?: number;
    daysMissed?: number;
    storiesMonth?: number;
    reelsMonth?: number;
    views: number | null;
  }>;
  needsCoaching: Array<{
    pageId: string;
    cityName: string;
    username?: string | null;
    completionPct: number | null;
    daysComplete?: number;
    countableDays?: number;
    missedDays: number;
    storiesMonth?: number;
    reelsMonth?: number;
  }>;
  execution?: {
    cycle: {
      complete: number;
      partial: number;
      missed: number;
      incomplete: number;
      countable: number;
      ratePct: number | null;
      storiesHitCount: number;
      storiesHitRatePct: number | null;
      storiesPosted: number;
      storiesTarget: number;
      reelsHitCount: number;
      reelsHitRatePct: number | null;
      reelsPosted: number;
      reelsTarget: number;
      pagesAbove80: number;
      totalPages: number;
    };
    today: {
      complete: number;
      partial: number;
      missed: number;
      incomplete: number;
      countable: number;
      ratePct: number | null;
      storiesHitCount: number;
      storiesHitRatePct: number | null;
      storiesPosted: number;
      storiesTarget: number;
      reelsHitCount: number;
      reelsHitRatePct: number | null;
      reelsPosted: number;
      reelsTarget: number;
      topPages: Array<{
        pageId: string;
        cityName: string;
        username: string | null;
        status: string;
        stories: number;
        storyMin: number;
        reels: number;
        reelMin: number;
        workPct: number;
      }>;
      needsActionPages: Array<{
        pageId: string;
        cityName: string;
        username: string | null;
        status: string;
        stories: number;
        storyMin: number;
        reels: number;
        reelMin: number;
        storiesShort: number;
        reelsShort: number;
        workPct: number;
      }>;
    };
  };
  tokenHealth: {
    healthy: number;
    expiring: number;
    actionRequired: number;
  };
}

type TrendMetric = "monthlyViews" | "reels" | "stories" | "followersGained";
type RankingMode = "views" | "followers";
type ExecScope = "cycle" | "today";
type ExecListTab = "top" | "action";
type SliceName = "Complete" | "Partial" | "Missed";

function CircularRing({
  pct,
  color,
  size = 46,
  strokeWidth = 5,
}: {
  pct: number | null;
  color: string;
  size?: number;
  strokeWidth?: number;
}) {
  const safePct = pct !== null ? Math.max(0, Math.min(100, pct)) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - safePct / 100);

  return (
    <div
      className="relative shrink-0 flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--chart-track)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute font-display text-[10.5px] font-bold tabular-nums text-fg">
        {pct !== null ? `${Math.round(pct)}%` : "—"}
      </span>
    </div>
  );
}

const OVERVIEW_MONTHS = [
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

export default function OverviewPage() {
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const isDefaultCurrent =
    selectedYear === now.getFullYear() && selectedMonth === now.getMonth() + 1;
  const apiUrl = isDefaultCurrent
    ? "/api/overview"
    : `/api/overview?year=${selectedYear}&month=${selectedMonth}`;

  const [data, setData] = useState<OverviewData | null>(() =>
    getCachedJson<OverviewData>(apiUrl)
  );
  const [error, setError] = useState<string | null>(null);
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("monthlyViews");
  const [rankingMode, setRankingMode] = useState<RankingMode>("views");
  const [execScope, setExecScope] = useState<ExecScope>("cycle");
  const [execListTab, setExecListTab] = useState<ExecListTab>("top");
  const [focusedSlice, setFocusedSlice] = useState<SliceName | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    async (force = false) => {
      try {
        const cached = getCachedJson<OverviewData>(apiUrl);
        if (cached && !force) setData(cached);
        const json = await fetchJsonCached<OverviewData>(apiUrl, {
          force,
          staleMs: 25_000,
        });
        setData(json);
      } catch (e) {
        if (e instanceof Error && e.message.includes("401")) {
          window.location.href = "/login";
          return;
        }
        setError(e instanceof Error ? e.message : "Failed to load");
      }
    },
    [apiUrl]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sync-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "daily_live" }),
      });
      let state = await res.json();
      if (!res.ok) throw new Error(state.error || "Sync failed");

      // Poll until the non-blocking background job finishes
      while (state.status === "running") {
        setNotice(
          `Syncing live updates (${state.completedPages}/${state.totalPages} pages)...`
        );
        await new Promise((r) => setTimeout(r, 1000));
        const pollRes = await fetch("/api/sync-all", { cache: "no-store" });
        if (!pollRes.ok) break;
        state = await pollRes.json();
      }

      const summaryMsg = `Synced ${state.succeeded}/${state.totalPages} active pages${state.failed ? ` (${state.failed} failed)` : ""}.`;
      emitToast(summaryMsg, state.failed > 0 ? "info" : "success");
      setNotice(null);
      invalidateClientCache();
      await load(true);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : "Sync failed";
      emitToast(errMsg, "error");
      setNotice(null);
    } finally {
      setSyncingAll(false);
    }
  };

  if (error) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-4 w-4 text-danger" />}
        title="Unable to load overview"
        description={error}
      />
    );
  }

  if (!data) return <PageSkeleton />;

  const {
    summary,
    cycle,
    cycleCompliance,
    execution,
    trend30d,
    monthlyViewsSeries = [],
    topByViews,
    topByFollowers,
    goalPacing,
    topPerformers,
    needsCoaching,
    tokenHealth,
  } = data;

  // Countable execution snapshot for the active scope (Cycle vs Today Live)
  // Always excludes sync-incomplete so Complete + Partial + Missed = 100.0% cleanly
  const activeExec =
    execScope === "today" && execution?.today
      ? {
          unitShort: "p",
          unitLabel: "pages",
          complete: execution.today.complete,
          partial: execution.today.partial,
          missed: execution.today.missed,
          incomplete: execution.today.incomplete,
          countable: execution.today.countable,
          ratePct: execution.today.ratePct,
          storiesHitCount: execution.today.storiesHitCount,
          storiesHitRatePct: execution.today.storiesHitRatePct,
          storiesPosted: execution.today.storiesPosted,
          storiesTarget: execution.today.storiesTarget,
          reelsHitCount: execution.today.reelsHitCount,
          reelsHitRatePct: execution.today.reelsHitRatePct,
          reelsPosted: execution.today.reelsPosted,
          reelsTarget: execution.today.reelsTarget,
        }
      : {
          unitShort: "d",
          unitLabel: "page-days",
          complete: execution?.cycle.complete ?? cycleCompliance.complete,
          partial: execution?.cycle.partial ?? cycleCompliance.partial,
          missed: execution?.cycle.missed ?? cycleCompliance.missed,
          incomplete: execution?.cycle.incomplete ?? cycleCompliance.incomplete,
          countable: execution?.cycle.countable ?? cycleCompliance.countable,
          ratePct: execution?.cycle.ratePct ?? cycleCompliance.ratePct,
          storiesHitCount: execution?.cycle.storiesHitCount ?? 0,
          storiesHitRatePct: execution?.cycle.storiesHitRatePct ?? null,
          storiesPosted:
            execution?.cycle.storiesPosted ?? summary.totalStoriesMonth,
          storiesTarget: execution?.cycle.storiesTarget ?? 0,
          reelsHitCount: execution?.cycle.reelsHitCount ?? 0,
          reelsHitRatePct: execution?.cycle.reelsHitRatePct ?? null,
          reelsPosted: execution?.cycle.reelsPosted ?? summary.totalReelsMonth,
          reelsTarget: execution?.cycle.reelsTarget ?? 0,
        };

  const countableDenom = Math.max(1, activeExec.countable);
  const donutSlices: Array<{
    name: SliceName;
    value: number;
    pct: number;
    color: string;
    dotClass: string;
    textClass: string;
    bgClass: string;
    borderClass: string;
    glowClass: string;
    desc: string;
  }> = [
    {
      name: "Complete",
      value: activeExec.complete,
      pct: Math.round((activeExec.complete / countableDenom) * 1000) / 10,
      color: "url(#slaDonutGrad)",
      dotClass: "bg-success",
      textClass: "text-success",
      bgClass: "bg-success-soft",
      borderClass: "border-success-border",
      glowClass: "glow-success",
      desc: `Hit both ${data.defaultStoryMin ?? 15} stories & ${data.defaultReelMin ?? 2} ${(data.defaultReelMin ?? 2) === 1 ? "reel" : "reels"}`,
    },
    {
      name: "Partial",
      value: activeExec.partial,
      pct: Math.round((activeExec.partial / countableDenom) * 1000) / 10,
      color: "var(--warning)",
      dotClass: "bg-warning",
      textClass: "text-warning",
      bgClass: "bg-warning-soft",
      borderClass: "border-warning-border",
      glowClass: "glow-warning",
      desc: "Posted, short of daily target",
    },
    {
      name: "Missed",
      value: activeExec.missed,
      pct: Math.round((activeExec.missed / countableDenom) * 1000) / 10,
      color: "var(--danger)",
      dotClass: "bg-danger",
      textClass: "text-danger",
      bgClass: "bg-danger-soft",
      borderClass: "border-danger-border",
      glowClass: "glow-danger",
      desc: "Zero stories & zero reels",
    },
  ];
  const donutData = donutSlices.filter((d) => d.value > 0);
  const activeFocusedObj = focusedSlice
    ? donutSlices.find((s) => s.name === focusedSlice) ?? null
    : null;

  const trendConfig: Record<
    TrendMetric,
    {
      title: string;
      subtitle: string;
      tooltipLabel: string;
      color: string;
      fillId: string;
      stat1Label: string;
      stat1Val: string;
      stat2Label: string;
      stat2Val: string;
      stat3Label: string;
      stat3Val: string;
    }
  > = {
    monthlyViews: {
      title: `Monthly Reel Views Growth (${cycle.label})`,
      subtitle: `Cumulative monthly views across all reels published in ${cycle.label} (${summary.totalPages} pages)`,
      tooltipLabel: "Cumulative Monthly Views",
      color: "var(--primary)",
      fillId: "gradViews",
      stat1Label: "Month Views",
      stat1Val: formatCompact(summary.monthlyReelViews),
      stat2Label: "Reels Published",
      stat2Val: formatNumber(summary.totalReelsMonth),
      stat3Label: "Avg / Reel",
      stat3Val: formatCompact(summary.avgViewsPerReel),
    },
    reels: {
      title: "30-Day Daily Reels Published",
      subtitle: `Total reels uploaded per day across all ${summary.totalPages} pages`,
      tooltipLabel: "Reels Published",
      color: "var(--success)",
      fillId: "gradReels",
      stat1Label: "30d Reels",
      stat1Val: formatNumber(trend30d.reduce((s, d) => s + d.reels, 0)),
      stat2Label: "Daily Avg",
      stat2Val: `${(trend30d.reduce((s, d) => s + d.reels, 0) / Math.max(1, trend30d.length)).toFixed(1)}/day`,
      stat3Label: "Peak Day",
      stat3Val: `${Math.max(0, ...trend30d.map((d) => d.reels))} reels`,
    },
    stories: {
      title: "30-Day Daily Stories Published",
      subtitle: `Total stories archived per day across all ${summary.totalPages} pages`,
      tooltipLabel: "Stories Published",
      color: "var(--primary-light)",
      fillId: "gradStories",
      stat1Label: "30d Stories",
      stat1Val: formatNumber(trend30d.reduce((s, d) => s + d.stories, 0)),
      stat2Label: "Daily Avg",
      stat2Val: `${Math.round(trend30d.reduce((s, d) => s + d.stories, 0) / Math.max(1, trend30d.length))}/day`,
      stat3Label: "Peak Day",
      stat3Val: formatNumber(Math.max(0, ...trend30d.map((d) => d.stories))),
    },
    followersGained: {
      title: "30-Day Net Followers Growth",
      subtitle: `Daily net followers gained across all ${summary.totalPages} pages`,
      tooltipLabel: "Followers Gained",
      color: "var(--success)",
      fillId: "gradFollowers",
      stat1Label: "30d Gain",
      stat1Val: `+${formatCompact(trend30d.reduce((s, d) => s + d.followersGained, 0))}`,
      stat2Label: "Daily Avg",
      stat2Val: `+${formatNumber(Math.round(trend30d.reduce((s, d) => s + d.followersGained, 0) / Math.max(1, trend30d.length)))}/day`,
      stat3Label: "Peak Day",
      stat3Val: `+${formatCompact(Math.max(0, ...trend30d.map((d) => d.followersGained)))}`,
    },
  };

  const activeTrend = trendConfig[trendMetric];
  const trendChartData =
    trendMetric === "monthlyViews"
      ? monthlyViewsSeries.map((pt) => ({
          label: pt.label,
          value: pt.cumulativeViews,
        }))
      : trend30d.map((pt) => ({
          label: pt.label,
          value: pt[trendMetric],
        }));

  const barData: Array<{
    pageId: string;
    cityName: string;
    username: string | null;
    value: number;
  }> = rankingMode === "views" ? topByViews : topByFollowers;

  const todayCompletePct =
    summary.totalPages > 0
      ? Math.round((summary.pagesCompleteToday / summary.totalPages) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* 1. Executive Header (rendered inside unified 64px top navbar) */}
      <PageHeaderBar
        title="Overview"
        badges={
          <>
            <span className="glow-border glow-1 inline-flex items-center gap-1.5 rounded-md border border-border-strong bg-surface-2 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-fg-muted">
              <span className="dot-live-glow h-1.5 w-1.5 rounded-full" />
              {data.todayKey}
            </span>
            <span className="hidden text-xs text-fg-muted md:inline">
              Cycle <strong className="font-semibold text-fg">{cycle.label}</strong>{" "}
              (Day {cycle.elapsedDays}/{cycle.totalDays}) &middot; {data.timezone}
            </span>
          </>
        }
        actions={
          <>
            <div className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface-2 px-1 text-xs">
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                aria-label="Overview month"
                className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-xs font-semibold text-fg hover:bg-surface-3 focus:outline-none"
              >
                {OVERVIEW_MONTHS.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m.slice(0, 3)}
                  </option>
                ))}
              </select>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                aria-label="Overview year"
                className="h-7 cursor-pointer rounded-md bg-transparent px-1.5 text-xs font-semibold tabular-nums text-fg hover:bg-surface-3 focus:outline-none"
              >
                {[now.getFullYear() - 1, now.getFullYear()].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            {data.isAdmin && (
              <button
                type="button"
                disabled={syncingAll}
                onClick={handleSyncAll}
                className="btn-secondary-dark inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncingAll ? "animate-spin text-primary" : "text-fg-muted"}`}
                />
                {syncingAll ? "Syncing..." : "Sync All"}
              </button>
            )}
            <Link
              href="/daily-tracker"
              className="btn-secondary-dark inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium"
            >
              Daily Tracker
              <ArrowUpRight className="h-3 w-3 text-fg-subtle" />
            </Link>
            <Link
              href="/monthly-views"
              className="btn-primary-gradient inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-semibold"
            >
              Monthly Views
            </Link>
          </>
        }
      />

      {cycle.isCurrentCycle !== false &&
        summary.totalReelsMonth === 0 &&
        (summary.monthlyReelViews === null || summary.monthlyReelViews === 0) &&
        data.previousCycleYear &&
        data.previousCycleMonth && (
          <div className="glow-border glow-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-border bg-primary-soft px-3.5 py-2 text-xs text-fg">
            <span>
              New month started (<strong className="font-semibold">{cycle.label}</strong>) — no reels published yet today.
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedYear(data.previousCycleYear!);
                setSelectedMonth(data.previousCycleMonth!);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
            >
              View {data.previousCycleLabel} Data
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        )}

      {notice && (
        <div className="glow-border glow-2 flex items-center justify-between rounded-lg border border-primary-border bg-primary-soft px-3.5 py-2 text-xs text-fg">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] font-semibold text-primary-light underline transition-colors duration-150 hover:text-fg"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 2. Executive 5-Card KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard
          label="Monthly Views"
          value={formatCompact(summary.monthlyReelViews)}
          badge={
            summary.viewsMomPct !== null
              ? `${summary.viewsMomPct >= 0 ? "+" : ""}${summary.viewsMomPct}%`
              : cycle.label
          }
          subtext={
            summary.monthlyReelViews !== null
              ? `${formatNumber(summary.totalReelsMonth)} reels in ${cycle.label} · ${formatCompact(summary.avgViewsPerReel)}/reel`
              : "Awaiting reel insights"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Followers Gained"
          value={
            summary.followersGainedMonth !== null
              ? `${summary.followersGainedMonth > 0 ? "+" : ""}${formatCompact(summary.followersGainedMonth)}`
              : "—"
          }
          badge={
            summary.totalFollowersCurrent !== null &&
            summary.totalFollowersCurrent !== undefined
              ? `${formatNumber(summary.totalFollowersCurrent)} total`
              : summary.followerGrowthPct !== null
                ? `${summary.followerGrowthPct > 0 ? "+" : ""}${summary.followerGrowthPct}%`
                : undefined
          }
          subtext={
            summary.followerGrowthPct !== null && summary.followerGrowthPct !== 0
              ? `${summary.followerGrowthPct > 0 ? "+" : ""}${summary.followerGrowthPct}% net in ${cycle.label} · ${summary.totalPages} pages`
              : `Net growth in ${cycle.label} · ${formatNumber(summary.totalFollowersCurrent ?? 0)} followers`
          }
          tone={
            (summary.followersGainedMonth ?? 0) < 0 ? "warning" : "success"
          }
          icon={<UserPlus className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Cycle Compliance"
          value={formatPct(summary.cycleWorkPct ?? summary.cycleComplianceRate)}
          badge={
            execution?.cycle.reelsHitRatePct !== null &&
            execution?.cycle.reelsHitRatePct !== undefined
              ? `Reels ${execution.cycle.reelsHitRatePct}%`
              : undefined
          }
          subtext={`${cycleCompliance.complete} full · ${cycleCompliance.partial} partial · ${cycleCompliance.missed} missed (${cycleCompliance.countable}d)`}
          tone="accent"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Today's Readiness"
          value={
            summary.todayWorkPct !== undefined
              ? `${summary.todayWorkPct}%`
              : `${summary.pagesCompleteToday}/${summary.totalPages}`
          }
          badge={`${summary.pagesActiveToday ?? summary.pagesCompleteToday + summary.pagesPartialToday}/${summary.totalPages} active`}
          subtext={`${summary.totalStoriesToday}/${summary.totalStoriesTargetToday} Stories · ${summary.totalReelsToday}/${summary.totalReelsTargetToday} Reels${(summary.totalPostsToday ?? 0) > 0 ? ` · +${summary.totalPostsToday} Posts` : ""}`}
          tone={
            (summary.todayWorkPct ?? todayCompletePct) >= 75
              ? "success"
              : "warning"
          }
          icon={<Images className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Monthly Content"
          value={`${formatNumber(summary.totalReelsMonth)} Reels`}
          badge={
            (summary.totalPostsMonth ?? 0) > 0
              ? `+${formatNumber(summary.totalPostsMonth ?? 0)} Posts`
              : undefined
          }
          subtext={`${formatNumber(summary.totalStoriesMonth)} Stories · ${formatNumber(summary.totalReelsMonth + (summary.totalPostsMonth ?? 0))} total · ${formatCompact(summary.avgViewsPerItem ?? summary.avgViewsPerReel)}/item`}
          tone="default"
          icon={<Film className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Section 1 (Full Width): Cumulative Monthly Views & Daily Publishing Trend */}
      <section className="card-surface p-5">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              {activeTrend.title}
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              {activeTrend.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="glow-border glow-1 flex items-center gap-4 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-[11px] tabular-nums">
              <div>
                <span className="text-fg-subtle">{activeTrend.stat1Label} </span>
                <strong className="font-bold text-fg">
                  {activeTrend.stat1Val}
                </strong>
              </div>
              <span className="h-3 w-px bg-border-strong" />
              <div>
                <span className="text-fg-subtle">{activeTrend.stat2Label} </span>
                <strong className="font-bold text-fg">
                  {activeTrend.stat2Val}
                </strong>
              </div>
              <span className="h-3 w-px bg-border-strong" />
              <div>
                <span className="text-fg-subtle">{activeTrend.stat3Label} </span>
                <strong className="font-bold text-primary-light">
                  {activeTrend.stat3Val}
                </strong>
              </div>
            </div>

            <div className="seg-group inline-flex text-[11px]">
              {(
                [
                  { id: "monthlyViews", label: "Monthly Views" },
                  { id: "reels", label: "Reels / Day" },
                  { id: "stories", label: "Stories / Day" },
                  { id: "followersGained", label: "Followers" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTrendMetric(tab.id)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    trendMetric === tab.id ? "seg-item-active" : "seg-item"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="h-[245px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              key={trendMetric}
              data={trendChartData}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="gradViews" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-area-start)" />
                  <stop offset="100%" stopColor="var(--chart-area-end)" />
                </linearGradient>
                <linearGradient id="gradReels" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--success)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--success)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gradFollowers" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--success)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--success)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gradStories" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--primary-light)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--primary-light)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--chart-grid)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={34}
              />
              <YAxis
                tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                tickFormatter={(v) => formatCompact(Number(v))}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                formatter={(v) => [
                  trendMetric === "followersGained"
                    ? `+${formatNumber(Number(v))}`
                    : formatNumber(Number(v)),
                  activeTrend.tooltipLabel,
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
              <Area
                type="monotone"
                dataKey="value"
                stroke={activeTrend.color}
                strokeWidth={2.25}
                fill={`url(#${activeTrend.fillId})`}
                isAnimationActive={false}
                activeDot={{
                  r: 4.5,
                  strokeWidth: 2,
                  stroke: activeTrend.color,
                  fill: "var(--text)",
                  style: { filter: "drop-shadow(0 0 6px var(--chart-dot-glow))" },
                }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* 4. Section 2 (Full Width): Execution & Compliance Breakdown */}
      <section className="card-surface p-5">
        <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              Execution &amp; Compliance Breakdown
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              {execScope === "cycle"
                ? `${cycle.label} cycle · ${activeExec.countable} countable page-days`
                : `Live today (${data.todayKey}) · ${activeExec.countable} countable active pages`}
              {activeExec.incomplete > 0
                ? ` · ${activeExec.incomplete} sync-incomplete excluded from score`
                : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="seg-group inline-flex text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setExecScope("cycle");
                  setFocusedSlice(null);
                }}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  execScope === "cycle" ? "seg-item-active" : "seg-item"
                }`}
              >
                {cycle.label} Cycle
              </button>
              <button
                type="button"
                onClick={() => {
                  setExecScope("today");
                  setFocusedSlice(null);
                }}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  execScope === "today" ? "seg-item-active" : "seg-item"
                }`}
              >
                Today Live
              </button>
            </div>

            <Link
              href={execScope === "today" ? "/daily-tracker" : "/pages"}
              className="text-[11.5px] font-semibold text-primary-light transition-colors duration-150 hover:text-fg hover:underline"
            >
              {execScope === "today" ? "Daily Checklist →" : "Weekly Matrix →"}
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
          {/* Column 1: Interactive Countable Execution Donut (Complete + Partial + Missed = 100%) */}
          <div className="lg:col-span-4 flex flex-col justify-between lg:border-r lg:border-border lg:pr-6">
            <div className="flex flex-col items-center">
              <div className="relative h-[182px] w-[182px]">
                <svg
                  className="pointer-events-none absolute inset-0"
                  width={182}
                  height={182}
                  aria-hidden="true"
                >
                  <circle
                    cx={91}
                    cy={91}
                    r={69}
                    fill="none"
                    stroke="var(--chart-track)"
                    strokeWidth={22}
                  />
                </svg>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart key={execScope}>
                    <defs>
                      <linearGradient
                        id="slaDonutGrad"
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="100%"
                      >
                        <stop offset="0%" stopColor="var(--ig-grad-start)" />
                        <stop offset="55%" stopColor="var(--ig-grad-mid)" />
                        <stop offset="100%" stopColor="var(--ig-grad-end)" />
                      </linearGradient>
                    </defs>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={58}
                      outerRadius={80}
                      paddingAngle={2.5}
                      strokeWidth={0}
                      isAnimationActive={false}
                      onMouseEnter={(_, idx) => {
                        const hit = donutData[idx];
                        if (hit) setFocusedSlice(hit.name);
                      }}
                      onMouseLeave={() => setFocusedSlice(null)}
                      onClick={(_, idx) => {
                        const hit = donutData[idx];
                        if (!hit) return;
                        setFocusedSlice((prev) =>
                          prev === hit.name ? null : hit.name
                        );
                      }}
                    >
                      {donutData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={entry.color}
                          opacity={
                            focusedSlice && focusedSlice !== entry.name
                              ? 0.35
                              : 1
                          }
                          style={{ cursor: "pointer" }}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v, name) => [
                        `${v} ${activeExec.unitLabel}`,
                        String(name),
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
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-display text-2xl font-bold tabular-nums text-fg">
                    {activeFocusedObj
                      ? formatPct(activeFocusedObj.pct)
                      : formatPct(activeExec.ratePct)}
                  </span>
                  <span className="text-[10.5px] font-semibold text-fg-muted">
                    {activeFocusedObj
                      ? `${activeFocusedObj.name} (${activeFocusedObj.value}${activeExec.unitShort})`
                      : execScope === "cycle"
                        ? "SLA hit rate"
                        : "met today"}
                  </span>
                </div>
              </div>

              {/* Exact 100%-consistent 3-outcome clickable pills */}
              <div className="mt-3 grid w-full grid-cols-3 gap-2">
                {donutSlices.map((s) => {
                  const isSelected = focusedSlice === s.name;
                  return (
                    <button
                      key={s.name}
                      type="button"
                      onMouseEnter={() => setFocusedSlice(s.name)}
                      onMouseLeave={() => setFocusedSlice(null)}
                      onClick={() =>
                        setFocusedSlice((prev) =>
                          prev === s.name ? null : s.name
                        )
                      }
                      title={s.desc}
                      className={`glow-border ${s.glowClass} glow-hover rounded-lg border px-2 py-1.5 text-center transition-colors duration-150 ${
                        isSelected
                          ? `${s.borderClass} ${s.bgClass}`
                          : "border-border bg-surface-2 hover:border-border-strong hover:bg-surface-3"
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1 text-[10px] font-semibold text-fg-muted">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${s.dotClass}`}
                        />
                        {s.name}
                      </div>
                      <div
                        className={`mt-0.5 font-display text-xs font-bold tabular-nums ${s.textClass}`}
                      >
                        {s.pct.toFixed(1)}%
                      </div>
                      <div className="text-[10px] tabular-nums text-fg-subtle">
                        {s.value}
                        {activeExec.unitShort}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {activeExec.incomplete > 0 && (
              <div className="mt-2.5 text-center text-[10.5px] text-fg-subtle">
                Excludes{" "}
                <strong className="font-semibold text-fg-muted">
                  {activeExec.incomplete}
                </strong>{" "}
                sync-incomplete {activeExec.unitLabel} (never penalizes team)
              </div>
            )}
          </div>

          {/* Column 2: Real Task Execution Circular Rings (Stories SLA, Reels SLA, Combined SLA) */}
          <div className="lg:col-span-4 flex flex-col justify-between lg:border-r lg:border-border lg:pr-6">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                  Task Execution Pillars
                </span>
                <span className="text-[10.5px] text-fg-muted">
                  {execScope === "cycle"
                    ? `${activeExec.countable} countable days`
                    : `${activeExec.countable} active pages`}
                </span>
              </div>

              <div className="space-y-3">
                {/* Ring 1: Stories Quota Execution */}
                <div className="glow-border glow-2 glow-hover flex items-center gap-3.5 rounded-lg border border-border bg-surface-2 p-3 transition-colors duration-150 hover:border-border-strong">
                  <CircularRing
                    pct={activeExec.storiesHitRatePct}
                    color="var(--primary)"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-bold text-fg">
                        Stories Quota ({data.defaultStoryMin ?? 15}/d)
                      </span>
                      <span className="text-[11px] font-semibold tabular-nums text-primary-light">
                        {activeExec.storiesHitCount}/{activeExec.countable}
                        {activeExec.unitShort} hit
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] tabular-nums text-fg-muted">
                      {formatNumber(activeExec.storiesPosted)} /{" "}
                      {formatNumber(activeExec.storiesTarget)} stories published
                    </p>
                  </div>
                </div>

                {/* Ring 2: Reels Quota Execution */}
                <div className="glow-border glow-2 glow-hover flex items-center gap-3.5 rounded-lg border border-border bg-surface-2 p-3 transition-colors duration-150 hover:border-border-strong">
                  <CircularRing
                    pct={activeExec.reelsHitRatePct}
                    color="var(--success)"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-bold text-fg">
                        Reels Quota ({data.defaultReelMin ?? 2}/d)
                      </span>
                      <span className="text-[11px] font-semibold tabular-nums text-success">
                        {activeExec.reelsHitCount}/{activeExec.countable}
                        {activeExec.unitShort} hit
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] tabular-nums text-fg-muted">
                      {formatNumber(activeExec.reelsPosted)} /{" "}
                      {formatNumber(activeExec.reelsTarget)} reels published
                    </p>
                  </div>
                </div>

                {/* Ring 3: Full Combined Daily SLA */}
                <div className="glow-border glow-2 glow-hover flex items-center gap-3.5 rounded-lg border border-border bg-surface-2 p-3 transition-colors duration-150 hover:border-border-strong">
                  <CircularRing
                    pct={activeExec.ratePct}
                    color={
                      (activeExec.ratePct ?? 0) >= 80
                        ? "var(--success)"
                        : (activeExec.ratePct ?? 0) >= 60
                          ? "var(--primary)"
                          : (activeExec.ratePct ?? 0) >= 35
                            ? "var(--warning)"
                            : "var(--danger)"
                    }
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-bold text-fg">
                        Full Daily SLA (Both)
                      </span>
                      <span className="text-[11px] font-semibold tabular-nums text-fg">
                        {activeExec.complete}/{activeExec.countable}
                        {activeExec.unitShort} met
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] tabular-nums text-fg-muted">
                      {execScope === "cycle"
                        ? `${execution?.cycle.pagesAbove80 ?? 0}/${summary.totalPages} pages holding ≥80% SLA`
                        : `${activeExec.partial + activeExec.missed} pages still short before midnight`}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Column 3: Spacious Tabbed Real Execution Page List */}
          <div className="lg:col-span-4 flex flex-col justify-between">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                  Page Execution
                </span>
                <div className="seg-group inline-flex text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setExecListTab("top")}
                    className={`rounded px-2 py-0.5 font-semibold ${
                      execListTab === "top" ? "seg-item-active" : "seg-item"
                    }`}
                  >
                    Top Executing
                  </button>
                  <button
                    type="button"
                    onClick={() => setExecListTab("action")}
                    className={`rounded px-2 py-0.5 font-semibold ${
                      execListTab === "action" ? "seg-item-active" : "seg-item"
                    }`}
                  >
                    Needs Action
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {execScope === "cycle"
                  ? (execListTab === "top" ? topPerformers : needsCoaching).map(
                      (p, idx) => {
                        const isTop = execListTab === "top";
                        const missedVal =
                          "missedDays" in p
                            ? p.missedDays
                            : (p.daysMissed ?? 0);
                        return (
                          <Link
                            key={p.pageId}
                            href={`/pages/${p.pageId}`}
                            className="glow-border glow-2 glow-hover flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 transition-colors duration-150 hover:border-primary-border hover:bg-surface-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10.5px] font-semibold tabular-nums text-fg-subtle">
                                  {idx + 1}.
                                </span>
                                <span className="truncate text-xs font-bold text-fg">
                                  {p.cityName}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[10.5px] tabular-nums text-fg-muted">
                                {p.daysComplete ?? 0}/{p.countableDays ?? 0} days
                                met &middot; {formatNumber(p.storiesMonth)} Stories ·{" "}
                                {p.reelsMonth ?? 0} Reels
                                {!isTop && missedVal > 0
                                  ? ` · ${missedVal} missed`
                                  : ""}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-md border px-2 py-0.5 font-display text-xs font-bold tabular-nums ${
                                isTop
                                  ? "border-success-border bg-success-soft text-success glow-chip-success"
                                  : "border-danger-border bg-danger-soft text-danger glow-chip-danger"
                              }`}
                            >
                              {formatPct(p.completionPct)}
                            </span>
                          </Link>
                        );
                      }
                    )
                  : (execListTab === "top"
                      ? (execution?.today.topPages ?? [])
                      : (execution?.today.needsActionPages ?? [])
                    ).map((p, idx) => {
                      const isTop = execListTab === "top";
                      const storiesShort = Math.max(0, p.storyMin - p.stories);
                      const reelsShort = Math.max(0, p.reelMin - p.reels);
                      return (
                        <Link
                          key={p.pageId}
                          href={`/pages/${p.pageId}`}
                          className="glow-border glow-2 glow-hover flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 transition-colors duration-150 hover:border-primary-border hover:bg-surface-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10.5px] font-semibold tabular-nums text-fg-subtle">
                                {idx + 1}.
                              </span>
                              <span className="truncate text-xs font-bold text-fg">
                                {p.cityName}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[10.5px] tabular-nums text-fg-muted">
                              {p.stories}/{p.storyMin} Stories &middot;{" "}
                              {p.reels}/{p.reelMin} Reels
                              {!isTop && (storiesShort > 0 || reelsShort > 0)
                                ? ` · short ${[
                                    storiesShort > 0 ? `${storiesShort} Stories` : null,
                                    reelsShort > 0 ? `${reelsShort} ${reelsShort === 1 ? "Reel" : "Reels"}` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}`
                                : ""}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 font-display text-xs font-bold tabular-nums ${
                              isTop
                                ? "border-success-border bg-success-soft text-success glow-chip-success"
                                : p.workPct === 0
                                  ? "border-danger-border bg-danger-soft text-danger glow-chip-danger"
                                  : "border-warning-border bg-warning-soft text-warning glow-chip-warning"
                            }`}
                          >
                            {p.workPct}%
                          </span>
                        </Link>
                      );
                    })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Section 3 (Full Width): All Pages Performance — Vertical Bar Graph */}
      <section className="card-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              All Pages Performance ({cycle.label})
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              {rankingMode === "views"
                ? `All ${barData.length} pages ranked by monthly reel views`
                : `All ${barData.length} pages ranked by net monthly followers gained`}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="seg-group inline-flex text-[11px]">
              <button
                type="button"
                onClick={() => setRankingMode("views")}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  rankingMode === "views" ? "seg-item-active" : "seg-item"
                }`}
              >
                Views
              </button>
              <button
                type="button"
                onClick={() => setRankingMode("followers")}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  rankingMode === "followers" ? "seg-item-active" : "seg-item"
                }`}
              >
                Followers
              </button>
            </div>
            <Link
              href="/monthly-views"
              className="text-[11.5px] font-semibold text-primary-light transition-colors duration-150 hover:text-fg hover:underline"
            >
              Monthly Breakdown &rarr;
            </Link>
          </div>
        </div>

        <div className="overflow-x-auto">
          <div
            className="h-[360px]"
            style={{
              minWidth:
                barData.length > 20 ? `${barData.length * 54}px` : "100%",
            }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                key={rankingMode}
                data={barData}
                margin={{ top: 24, right: 16, left: 4, bottom: 12 }}
                barCategoryGap="24%"
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                  vertical={false}
                />
                <XAxis
                  dataKey="cityName"
                  interval={0}
                  angle={-28}
                  textAnchor="end"
                  height={58}
                  tick={{ fontSize: 11, fill: "var(--text-muted)", fontWeight: 500 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                  tickFormatter={(v) =>
                    rankingMode === "views"
                      ? formatCompact(Number(v))
                      : `+${formatCompact(Number(v))}`
                  }
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  cursor={{ fill: "var(--primary-soft)" }}
                  formatter={(v) => [
                    rankingMode === "views"
                      ? formatNumber(Number(v))
                      : `+${formatNumber(Number(v))}`,
                    rankingMode === "views"
                      ? "Monthly Views"
                      : "Followers Gained",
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
                <Bar
                  dataKey="value"
                  fill={rankingMode === "views" ? "var(--primary)" : "var(--success)"}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="value"
                    position="top"
                    offset={6}
                    formatter={(v) =>
                      rankingMode === "views"
                        ? formatCompact(Number(v))
                        : `+${formatCompact(Number(v))}`
                    }
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      fill: "var(--text-muted)",
                    }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* 6. Section 4 (Full Width): Monthly Views Target Pacing */}
      <section className="card-surface p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-primary" />
            <div>
              <h2 className="font-display text-sm font-semibold text-fg">
                Monthly Views Target Pacing
              </h2>
              <p className="text-[11.5px] text-fg-muted">
                Optional monthly view goals with pace-based end-of-cycle projections
              </p>
            </div>
          </div>
          <Link
            href="/settings?tab=sync"
            className="text-[11.5px] font-semibold text-primary-light transition-colors duration-150 hover:text-fg hover:underline"
          >
            Configure targets &rarr;
          </Link>
        </div>

        {goalPacing.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong bg-surface-2 py-4 text-center text-xs text-fg-muted">
            No optional monthly view targets configured. Add per-page targets in Settings &rarr; Sync Rules to track goal pacing here.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {goalPacing.map((g) => (
              <Link
                key={g.pageId}
                href={`/pages/${g.pageId}`}
                className="glow-border glow-2 glow-hover group rounded-lg border border-border bg-surface-2 p-3.5 transition-colors duration-150 hover:border-primary-border hover:bg-surface-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-bold text-fg transition-colors duration-150 group-hover:text-primary-light">
                    {g.cityName}
                  </span>
                  <span className="shrink-0 text-xs font-bold tabular-nums text-primary-light">
                    {formatPct(g.pct)}
                  </span>
                </div>
                <div className="mt-2">
                  <ProgressBar
                    current={g.currentViews}
                    target={g.target}
                    tone="accent"
                    showFraction={false}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[10.5px] tabular-nums text-fg-muted">
                  <span>
                    {formatCompact(g.currentViews)} / {formatCompact(g.target)}
                  </span>
                  {g.projected !== null && (
                    <span className="font-medium text-fg">
                      Proj. {formatCompact(g.projected)}
                    </span>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* 7. Section 5 (Full Width): API & Token Status */}
      <section className="card-surface p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-primary">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-semibold text-fg">
                API &amp; Token Status
              </h2>
              <p className="text-[11.5px] text-fg-muted">
                Instagram API with Instagram Login &middot; 60-day token lifecycle across {summary.totalPages} pages
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:w-[460px]">
            <div className="glow-border glow-success glow-hover rounded-lg border border-success-border bg-success-soft px-3 py-2 text-center">
              <div className="font-display text-base font-bold tabular-nums text-success">
                {tokenHealth.healthy}
              </div>
              <div className="text-[10px] font-semibold text-success">
                Healthy
              </div>
            </div>
            <div className="glow-border glow-warning glow-hover rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-center">
              <div className="font-display text-base font-bold tabular-nums text-warning">
                {tokenHealth.expiring}
              </div>
              <div className="text-[10px] font-semibold text-warning">
                Expiring &lt;7d
              </div>
            </div>
            <div className="glow-border glow-danger glow-hover rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-center">
              <div className="font-display text-base font-bold tabular-nums text-danger">
                {tokenHealth.actionRequired}
              </div>
              <div className="text-[10px] font-semibold text-danger">
                Action Needed
              </div>
            </div>
            <div className="glow-border glow-2 glow-hover rounded-lg border border-border bg-surface-2 px-3 py-2 text-center">
              <div className="font-display text-base font-bold tabular-nums text-fg">
                {summary.activeAlertsCount}
              </div>
              <div className="text-[10px] font-semibold text-fg-muted">
                Open Alerts
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href="/alerts"
              className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              Alerts Inbox
            </Link>
            <Link
              href="/settings?tab=accounts"
              className="inline-flex items-center gap-1 rounded-lg border border-primary bg-primary-strong px-3 py-1.5 text-xs font-semibold text-on-accent transition-colors duration-150 hover:bg-primary"
            >
              Manage Accounts &rarr;
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
