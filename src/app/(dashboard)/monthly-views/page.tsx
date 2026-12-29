"use client";

import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileBarChart2,
  Film,
  Images,
  Layers,
  Lock,
  Radio,
  Search,
  TrendingUp,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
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
import { YoyComparisonPanel } from "@/components/monthly/YoyComparisonPanel";
import { MetricCard } from "@/components/ui/MetricCard";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import type { AccountType, PageStatus } from "@/lib/db/types";
import {
  fetchJsonCached,
  getCachedJson,
} from "@/lib/cache/client-cache";
import { formatCompact, formatNumber, formatPct } from "@/lib/format";
import { formatPostsCarouselsSummary } from "@/lib/metrics/media";

type PageClassification = "top" | "strong" | "growing" | "watchlist";

interface MonthlyRow {
  pageId: string;
  cityName: string;
  ownerLabel: string;
  username: string | null;
  accountType: AccountType | null;
  status: PageStatus;
  classification: PageClassification;
  reelsUploaded: number;
  carouselsUploaded?: number;
  singlePostsUploaded?: number;
  feedPostsUploaded?: number;
  totalViews: number | null;
  reelOnlyViews?: number | null;
  feedPostViews?: number | null;
  lockedMonthEndViews?: number | null;
  lateViewsSinceClose?: number | null;
  viewsGained: number | null;
  avgViewsPerReel: number | null;
  followersStart: number | null;
  followersEnd: number | null;
  followersGained: number | null;
  followerGrowthPct: number | null;
  storiesShared: number;
  avgStoriesPerDay: number | null;
  daysComplete: number;
  countableDays: number;
  daysMissed: number;
  daysIncomplete: number;
  completionPct: number | null;
  monthlyViewsTarget: number | null;
  targetProgressPct: number | null;
  prevMonthViews: number | null;
  viewsDeltaPct: number | null;
  priorYearViews?: number | null;
  yoyViewsDeltaPct?: number | null;
  isLocked?: boolean;
}

interface MonthlyViewsResponse {
  cycle: {
    label: string;
    year: number;
    month: number;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
  };
  isLockedMonth?: boolean;
  availableYears?: number[];
  previousCycleLabel: string;
  todayKey: string;
  timezone: string;
  summary: {
    totalPages: number;
    reelsUploaded: number;
    totalViews: number | null;
    viewsGained: number | null;
    avgViewsPerReel: number | null;
    followersGained: number | null;
    followerGrowthPct: number | null;
    storiesShared: number;
    fleetCompletionPct: number | null;
    tierCounts: Record<PageClassification, number>;
  };
  rows: MonthlyRow[];
}

type SortKey =
  | "cityName"
  | "reelsUploaded"
  | "totalViews"
  | "avgViewsPerReel"
  | "followersGained"
  | "storiesShared"
  | "completionPct";

type GroupMode = "flat" | "tier" | "owner";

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

const TIER_META: Record<
  PageClassification,
  { label: string; short: string; badge: string; bar: string; border: string }
> = {
  top: {
    label: "Top Performers",
    short: "Top",
    badge: "bg-success-soft text-success border-success-border glow-chip-success",
    bar: "bg-success",
    border: "border-l-success",
  },
  strong: {
    label: "Strong & Steady",
    short: "Strong",
    badge: "bg-primary-soft text-primary-light border-primary-border glow-border glow-1",
    bar: "bg-primary",
    border: "border-l-primary",
  },
  growing: {
    label: "Growing",
    short: "Growing",
    badge: "bg-warning-soft text-warning border-warning-border glow-chip-warning",
    bar: "bg-warning",
    border: "border-l-warning",
  },
  watchlist: {
    label: "Watchlist",
    short: "Watchlist",
    badge: "bg-danger-soft text-danger border-danger-border glow-chip-danger",
    bar: "bg-danger",
    border: "border-l-danger",
  },
};

const TIER_ORDER: PageClassification[] = [
  "top",
  "strong",
  "growing",
  "watchlist",
];

export default function MonthlyViewsPage() {
  const now = new Date();
  const [viewMode, setViewMode] = useState<"monthly" | "yoy">("monthly");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const initialMonthly = getCachedJson<MonthlyViewsResponse>(
    `/api/monthly-views?year=${now.getFullYear()}&month=${now.getMonth() + 1}`
  );
  const [data, setData] = useState<MonthlyViewsResponse | null>(initialMonthly);
  const [loading, setLoading] = useState(!initialMonthly);

  const [tierFilter, setTierFilter] = useState<PageClassification | "all">("all");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [search, setSearch] = useState("");
  const [groupMode, setGroupMode] = useState<GroupMode>("tier");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sortKey, setSortKey] = useState<SortKey>("totalViews");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const toggleGroupCollapse = (groupId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  useEffect(() => {
    const url = `/api/monthly-views?year=${year}&month=${month}`;
    const cached = getCachedJson<MonthlyViewsResponse>(url);
    if (cached && Array.isArray(cached.rows)) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    fetchJsonCached<MonthlyViewsResponse>(url, { staleMs: 30_000 })
      .then((d) => {
        if (d && Array.isArray(d.rows)) setData(d);
      })
      .catch((err) => {
        if (err instanceof Error && err.message.includes("401")) {
          window.location.href = "/login";
        }
      })
      .finally(() => setLoading(false));
  }, [year, month]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir(key === "cityName" ? "asc" : "desc");
    }
  };

  const owners = useMemo(() => {
    if (!data) return [];
    return Array.from(
      new Set(data.rows.map((r) => r.ownerLabel).filter(Boolean))
    ).sort();
  }, [data]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    const list = data.rows.filter((r) => {
      if (tierFilter !== "all" && r.classification !== tierFilter) return false;
      if (ownerFilter && r.ownerLabel !== ownerFilter) return false;
      if (!q) return true;
      return (
        r.cityName.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q) ||
        r.ownerLabel.toLowerCase().includes(q)
      );
    });

    const mul = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortKey === "cityName") {
        return a.cityName.localeCompare(b.cityName) * mul;
      }
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * mul;
    });
  }, [data, tierFilter, ownerFilter, search, sortKey, sortDir]);

  // Scoped totals across currently visible rows
  const scopedTotals = useMemo(() => {
    let reelsUploaded = 0;
    let totalViews = 0;
    let hasViews = false;
    let viewsGained = 0;
    let hasGained = false;
    let followersGained = 0;
    let hasFollowers = false;
    let followersStart = 0;
    let storiesShared = 0;
    let completeDays = 0;
    let countableDays = 0;

    for (const r of filteredRows) {
      reelsUploaded += r.reelsUploaded;
      storiesShared += r.storiesShared;
      completeDays += r.daysComplete;
      countableDays += r.countableDays;
      if (r.totalViews !== null) {
        totalViews += r.totalViews;
        hasViews = true;
      }
      if (r.viewsGained !== null) {
        viewsGained += r.viewsGained;
        hasGained = true;
      }
      if (r.followersGained !== null) {
        followersGained += r.followersGained;
        hasFollowers = true;
        followersStart += r.followersStart ?? 0;
      }
    }

    return {
      count: filteredRows.length,
      reelsUploaded,
      totalViews: hasViews ? totalViews : null,
      viewsGained: hasGained ? viewsGained : null,
      avgViewsPerReel:
        hasViews && reelsUploaded > 0
          ? Math.round(totalViews / reelsUploaded)
          : null,
      followersGained: hasFollowers ? followersGained : null,
      followerGrowthPct:
        hasFollowers && followersStart > 0
          ? Math.round((followersGained / followersStart) * 1000) / 10
          : null,
      storiesShared,
      completionPct:
        countableDays > 0
          ? Math.round((completeDays / countableDays) * 1000) / 10
          : null,
    };
  }, [filteredRows]);

  const groupedSections = useMemo(() => {
    if (groupMode === "flat") {
      return [{ id: "all", title: "", rows: filteredRows }];
    }
    if (groupMode === "tier") {
      return TIER_ORDER.map((tier) => ({
        id: tier,
        title: TIER_META[tier].label,
        tier,
        rows: filteredRows.filter((r) => r.classification === tier),
      })).filter((g) => g.rows.length > 0);
    }
    const byOwner = new Map<string, MonthlyRow[]>();
    for (const r of filteredRows) {
      const key = r.ownerLabel || "Unassigned";
      const arr = byOwner.get(key) ?? [];
      arr.push(r);
      byOwner.set(key, arr);
    }
    return Array.from(byOwner.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([owner, rows]) => ({ id: owner, title: owner, rows }));
  }, [filteredRows, groupMode]);

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      "Month",
      "City Page",
      "Handle",
      "Owner",
      "Classification",
      "Reels Uploaded",
      "Total Views (Cycle Reels)",
      "Views Gained (Snapshots)",
      "Avg Views / Reel",
      "Followers Gained",
      "Follower Growth %",
      "Current Followers",
      "Stories Shared",
      "Monthly Compliance %",
    ];
    const csvRows = filteredRows.map((r) => [
      data.cycle.label,
      r.cityName,
      r.username ? `@${r.username}` : "",
      r.ownerLabel,
      TIER_META[r.classification].label,
      String(r.reelsUploaded),
      r.totalViews !== null ? String(r.totalViews) : "",
      r.viewsGained !== null ? String(r.viewsGained) : "",
      r.avgViewsPerReel !== null ? String(r.avgViewsPerReel) : "",
      r.followersGained !== null ? String(r.followersGained) : "",
      r.followerGrowthPct !== null ? `${r.followerGrowthPct}%` : "",
      r.followersEnd !== null ? String(r.followersEnd) : "",
      String(r.storiesShared),
      r.completionPct !== null ? `${r.completionPct}%` : "",
    ]);

    const csv = [headers, ...csvRows]
      .map((line) =>
        line.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")
      )
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clubx-tracker-monthly-views-${year}-${String(month).padStart(2, "0")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const hasFilters =
    tierFilter !== "all" || ownerFilter !== "" || search.trim() !== "";
  const years =
    data.availableYears && data.availableYears.length > 0
      ? data.availableYears
      : [now.getFullYear(), now.getFullYear() - 1];

  const viewsChartData = [...filteredRows]
    .sort((a, b) => (b.totalViews ?? 0) - (a.totalViews ?? 0))
    .slice(0, 12)
    .map((r) => ({
      city: r.cityName,
      totalViews: r.totalViews ?? 0,
      viewsGained: r.viewsGained ?? 0,
    }));

  const followersChartData = [...filteredRows]
    .sort((a, b) => (b.followersGained ?? 0) - (a.followersGained ?? 0))
    .slice(0, 12)
    .map((r) => ({
      city: r.cityName,
      followersGained: r.followersGained ?? 0,
    }));

  const hasViewsChartData = viewsChartData.some(
    (d) => d.totalViews > 0 || d.viewsGained > 0
  );
  const hasFollowersChartData = followersChartData.some(
    (d) => d.followersGained !== 0
  );

  return (
    <div className="space-y-4">
      {/* 1. Header + View Mode Switcher + Month/Year Picker (unified 64px top navbar) */}
      <PageHeaderBar
        title="Monthly Views & Growth"
        badges={
          viewMode === "monthly" ? (
            <>
              <span className="glow-border glow-1 inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted tabular-nums">
                <Calendar className="h-3 w-3 text-primary-light" />
                {data.cycle.label}
              </span>
              {data.isLockedMonth ? (
                <span className="glow-border glow-1 inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                  <Lock className="h-2.5 w-2.5" />
                  Locked
                </span>
              ) : (
                <span className="glow-border glow-1 inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[10.5px] font-semibold text-primary-light">
                  <Radio className="h-2.5 w-2.5" />
                  Live Month
                </span>
              )}
            </>
          ) : undefined
        }
        subtitle={
          viewMode === "monthly"
            ? "Monthly reels uploaded, total views, followers gained & stories shared per page"
            : "Multi-year archive comparing locked month-end snapshots and late viral views"
        }
        actions={
          <>
            <div className="seg-group inline-flex text-xs">
              <button
                type="button"
                onClick={() => setViewMode("monthly")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors duration-150 ${
                  viewMode === "monthly" ? "seg-item-active" : "seg-item"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setViewMode("yoy")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors duration-150 ${
                  viewMode === "yoy" ? "seg-item-active" : "seg-item"
                }`}
              >
                Year-over-Year
              </button>
            </div>

            {viewMode === "monthly" && (
              <>
                <select
                  value={month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                  aria-label="Select month"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                  aria-label="Select year"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export CSV
                </button>
              </>
            )}
          </>
        }
      />

      {viewMode === "yoy" ? (
        <YoyComparisonPanel
          initialYear={year}
          onOpenMonth={(y, m) => {
            setYear(y);
            setMonth(m);
            setViewMode("monthly");
          }}
        />
      ) : (
        <>

      {/* 2. Compact 5-Card Monthly Totals Strip (Reacts to Filters) */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard
          label="Total Views"
          value={formatCompact(scopedTotals.totalViews)}
          badge={data.cycle.label}
          subtext={
            scopedTotals.viewsGained !== null
              ? `+${formatCompact(scopedTotals.viewsGained)} gained incl. older`
              : "No view data this month"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Reels Uploaded"
          value={formatNumber(scopedTotals.reelsUploaded)}
          subtext={
            scopedTotals.avgViewsPerReel !== null
              ? `Avg ${formatCompact(scopedTotals.avgViewsPerReel)} views / reel`
              : `Across ${scopedTotals.count} pages`
          }
          tone="accent"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Followers Gained"
          value={
            scopedTotals.followersGained !== null
              ? `${scopedTotals.followersGained >= 0 ? "+" : ""}${formatCompact(scopedTotals.followersGained)}`
              : "—"
          }
          badge={
            scopedTotals.followerGrowthPct !== null
              ? `${scopedTotals.followerGrowthPct >= 0 ? "+" : ""}${scopedTotals.followerGrowthPct}%`
              : undefined
          }
          subtext={`Net growth across ${scopedTotals.count} pages`}
          tone="success"
          icon={<UserPlus className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Stories Shared"
          value={formatNumber(scopedTotals.storiesShared)}
          subtext={
            data.cycle.elapsedDays > 0 && scopedTotals.count > 0
              ? `Avg ${(scopedTotals.storiesShared / (data.cycle.elapsedDays * scopedTotals.count)).toFixed(1)} stories / page / day`
              : "Archived before 24h expiry"
          }
          tone="default"
          icon={<Images className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Monthly Rate"
          value={formatPct(scopedTotals.completionPct)}
          subtext={`Day ${data.cycle.elapsedDays} of ${data.cycle.totalDays} · excl. incomplete`}
          tone="success"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Visual Comparison Charts (Monthly Views + Followers Gained) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="card-surface xl:col-span-7 p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13px] font-bold text-fg">
                Monthly Reel Views by Page ({data.cycle.label})
              </h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-fg-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-primary" />
                  Purple = views on reels uploaded this month,
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-chart-secondary" />
                  light violet = total gained incl. older reels
                </span>
              </p>
            </div>
          </div>
          <div className="h-48">
            {!hasViewsChartData ? (
              <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                No reel view data available for {data.cycle.label}.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={viewsChartData} margin={{ bottom: 18 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--chart-grid)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="city"
                    angle={-25}
                    textAnchor="end"
                    interval={0}
                    height={48}
                    tick={{ fontSize: 10, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                    tickFormatter={(v) => formatCompact(Number(v))}
                    axisLine={false}
                    tickLine={false}
                    width={42}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--primary-soft)" }}
                    formatter={(v, name) => [
                      formatNumber(Number(v)),
                      name === "totalViews"
                        ? "Reels Uploaded This Month"
                        : "Total Gained (incl. older)",
                    ]}
                    contentStyle={{
                      backgroundColor: "var(--surface-3)",
                      borderRadius: 8,
                      border: "1px solid var(--border-strong)",
                      color: "var(--text)",
                      fontSize: 11.5,
                      boxShadow: "var(--glow-halo-sm)",
                    }}
                    labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                    itemStyle={{ color: "var(--text-muted)" }}
                  />
                  <Bar
                    dataKey="totalViews"
                    fill="var(--primary)"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="viewsGained"
                    fill="var(--chart-secondary)"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="card-surface xl:col-span-5 p-4">
          <div className="mb-2.5">
            <h2 className="text-[13px] font-bold text-fg">
              Followers Gained by Page ({data.cycle.label})
            </h2>
            <p className="text-[11px] text-fg-muted">
              Net new followers captured across each city page this month
            </p>
          </div>
          <div className="h-48">
            {!hasFollowersChartData ? (
              <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                No follower growth data available for {data.cycle.label}.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={followersChartData} margin={{ bottom: 18 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="var(--chart-grid)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="city"
                    angle={-25}
                    textAnchor="end"
                    interval={0}
                    height={48}
                    tick={{ fontSize: 10, fill: "var(--text-muted)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                    tickFormatter={(v) => formatCompact(Number(v))}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--primary-soft)" }}
                    formatter={(v) => [
                      `+${formatNumber(Number(v))}`,
                      "Followers Gained",
                    ]}
                    contentStyle={{
                      backgroundColor: "var(--surface-3)",
                      borderRadius: 8,
                      border: "1px solid var(--border-strong)",
                      color: "var(--text)",
                      fontSize: 11.5,
                      boxShadow: "var(--glow-halo-sm)",
                    }}
                    labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                    itemStyle={{ color: "var(--text-muted)" }}
                  />
                  <Bar
                    dataKey="followersGained"
                    fill="var(--primary)"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* 4. Classification & Filtering Toolbar */}
      <div className="card-panel p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search city page, @handle, or owner..."
              className="input-dark w-full rounded-lg py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          <select
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="">All Owners ({owners.length})</option>
            {owners.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>

          <div className="seg-group inline-flex items-center text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 text-fg-subtle">
              <Layers className="h-3 w-3" />
              View:
            </span>
            {(
              [
                { id: "tier", label: "Classified by Tier" },
                { id: "owner", label: "By Owner" },
                { id: "flat", label: "Flat Table" },
              ] as const
            ).map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroupMode(g.id)}
                className={`rounded-md px-2 py-1 font-medium transition-colors duration-150 ${
                  groupMode === g.id ? "seg-item-active" : "seg-item"
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setTierFilter("all");
                setOwnerFilter("");
                setSearch("");
              }}
              className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
            >
              <X className="h-3.5 w-3.5" /> Reset
            </button>
          )}
        </div>

        {/* Classification Tier Chips */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
          <button
            type="button"
            onClick={() => setTierFilter("all")}
            className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors duration-150 ${
              tierFilter === "all" ? "chip-filter-active" : "chip-filter"
            }`}
          >
            All Pages ({data.summary.totalPages})
          </button>
          {TIER_ORDER.map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setTierFilter(tier)}
              className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors duration-150 ${
                tierFilter === tier ? "chip-filter-active" : "chip-filter"
              }`}
            >
              {TIER_META[tier].label} ({data.summary.tierCounts[tier]})
            </button>
          ))}
        </div>
      </div>

      {/* 5. Classified Monthly Performance Table (Fixed Proportions, 0px Overflow) */}
      <div className="card-surface overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<TrendingUp className="h-4 w-4" />}
              title="No pages match this filter"
              description="Reset filters or select another month to view monthly reels, views, followers gained, and stories shared."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] table-fixed border-collapse text-left text-xs">
              <colgroup>
                <col className="w-[21%]" />
                <col className="w-[10%]" />
                <col className="w-[15%]" />
                <col className="w-[10%]" />
                <col className="w-[14%]" />
                <col className="w-[12%]" />
                <col className="w-[9%]" />
                <col className="w-[9%]" />
              </colgroup>
              <thead className="bg-surface-2">
                <tr className="border-b border-border text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="border-r border-border px-3.5 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("cityName")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Instagram Page
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("reelsUploaded")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Reels
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("totalViews")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Total Views
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("avgViewsPerReel")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Avg / Reel
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("followersGained")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Followers Gain
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("storiesShared")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Stories Shared
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("completionPct")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Rate
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right whitespace-nowrap">
                    Report
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {groupedSections.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.id]);
                  const groupViews = group.rows.reduce(
                    (s, r) => s + (r.totalViews ?? 0),
                    0
                  );
                  const hasGroupViews = group.rows.some(
                    (r) => r.totalViews !== null
                  );
                  const groupReels = group.rows.reduce(
                    (s, r) => s + r.reelsUploaded,
                    0
                  );
                  const groupAvgPerReel =
                    hasGroupViews && groupReels > 0
                      ? Math.round(groupViews / groupReels)
                      : null;
                  const groupFollowers = group.rows.reduce(
                    (s, r) => s + (r.followersGained ?? 0),
                    0
                  );
                  const hasGroupFollowers = group.rows.some(
                    (r) => r.followersGained !== null
                  );
                  const groupStories = group.rows.reduce(
                    (s, r) => s + r.storiesShared,
                    0
                  );
                  const groupCompleteDays = group.rows.reduce(
                    (s, r) => s + r.daysComplete,
                    0
                  );
                  const groupCountableDays = group.rows.reduce(
                    (s, r) => s + r.countableDays,
                    0
                  );
                  const groupRate =
                    groupCountableDays > 0
                      ? Math.round(
                          (groupCompleteDays / groupCountableDays) * 1000
                        ) / 10
                      : null;
                  const tierBorder =
                    "tier" in group && group.tier
                      ? TIER_META[group.tier].border
                      : "border-l-primary";

                  return (
                    <Fragment key={group.id}>
                      {group.title && (
                        <tr
                          onClick={() => toggleGroupCollapse(group.id)}
                          className={`glow-edge-t cursor-pointer border-y border-border border-l-[3px] bg-surface-2 transition-colors duration-150 hover:bg-surface-3 ${tierBorder}`}
                        >
                          {/* Col 1: Group label & count */}
                          <td className="border-r border-border px-3 py-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isCollapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                              )}
                              <span className="truncate font-display text-xs font-semibold text-fg">
                                {group.title}
                              </span>
                              <span className="shrink-0 rounded border border-border-strong bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-fg-muted">
                                {group.rows.length}
                              </span>
                            </div>
                          </td>

                          {/* Col 2: Reels subtotal aligned with Reels column */}
                          <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                            {formatNumber(groupReels)}
                          </td>

                          {/* Col 3: Views subtotal aligned with Total Views column */}
                          <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                            {hasGroupViews ? formatCompact(groupViews) : "—"}
                          </td>

                          {/* Col 4: Avg / Reel aligned with Avg / Reel column */}
                          <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg-muted">
                            {formatCompact(groupAvgPerReel)}
                          </td>

                          {/* Col 5: Followers Gain subtotal aligned with Followers Gain column */}
                          <td
                            className={`border-r border-border px-3 py-2 text-right font-semibold tabular-nums ${
                              !hasGroupFollowers
                                ? "text-fg-muted"
                                : groupFollowers >= 0
                                  ? "text-success"
                                  : "text-danger"
                            }`}
                          >
                            {hasGroupFollowers
                              ? `${groupFollowers >= 0 ? "+" : ""}${formatNumber(groupFollowers)}`
                              : "—"}
                          </td>

                          {/* Col 6: Stories Shared subtotal aligned with Stories Shared column */}
                          <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                            {formatNumber(groupStories)}
                          </td>

                          {/* Col 7: Group compliance rate aligned with Rate column */}
                          <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                            {formatPct(groupRate)}
                          </td>

                          {/* Col 8: Subtotal label */}
                          <td className="px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                            Subtotal
                          </td>
                        </tr>
                      )}

                      {!isCollapsed &&
                        group.rows.map((r) => {
                          const tierInfo = TIER_META[r.classification];
                          return (
                            <tr
                              key={r.pageId}
                              className="transition-colors duration-150 hover:bg-surface-3"
                            >
                              {/* Col 1: Page & Tier */}
                              <td className="border-r border-border px-3.5 py-2.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Link
                                    href={`/pages/${r.pageId}`}
                                    className="truncate font-semibold text-fg transition-colors duration-150 hover:text-primary-light"
                                  >
                                    {r.cityName}
                                  </Link>
                                  <span
                                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold leading-none ${tierInfo.badge}`}
                                  >
                                    {tierInfo.short}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate text-[10.5px] text-fg-muted">
                                  {r.username ? `@${r.username}` : "Unconnected"}
                                  {r.ownerLabel ? ` · ${r.ownerLabel}` : ""}
                                </div>
                              </td>

                              {/* Col 2: Reels Uploaded + Carousels & Posts */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div className="font-bold tabular-nums text-fg">
                                  {formatNumber(r.reelsUploaded)} Reels
                                </div>
                                {(r.feedPostsUploaded ?? 0) > 0 ? (
                                  <div className="text-[10px] font-semibold tabular-nums text-info">
                                    +{formatPostsCarouselsSummary(r.carouselsUploaded ?? 0, r.singlePostsUploaded ?? 0)}
                                  </div>
                                ) : (
                                  <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                    {data.cycle.elapsedDays > 0
                                      ? `${((r.reelsUploaded / data.cycle.elapsedDays) * 7).toFixed(1)}/week`
                                      : "this month"}
                                  </div>
                                )}
                              </td>

                              {/* Col 3: Total Views */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <span className="font-bold tabular-nums text-fg">
                                    {formatCompact(r.totalViews)}
                                  </span>
                                  {r.viewsDeltaPct !== null && (
                                    <span
                                      title={`vs ${data.previousCycleLabel}`}
                                      className={`inline-flex items-center text-[10px] font-semibold tabular-nums ${
                                        r.viewsDeltaPct >= 0
                                          ? "text-success"
                                          : "text-danger"
                                      }`}
                                    >
                                      {r.viewsDeltaPct >= 0 ? (
                                        <ArrowUpRight className="h-3 w-3" />
                                      ) : (
                                        <ArrowDownRight className="h-3 w-3" />
                                      )}
                                      {Math.abs(r.viewsDeltaPct).toFixed(0)}%
                                    </span>
                                  )}
                                </div>
                                {r.monthlyViewsTarget ? (
                                  <div className="truncate text-[10.5px] font-semibold tabular-nums text-primary-light">
                                    {formatPct(r.targetProgressPct)} of{" "}
                                    {formatCompact(r.monthlyViewsTarget)}
                                  </div>
                                ) : r.lateViewsSinceClose &&
                                  r.lockedMonthEndViews !== null &&
                                  r.lockedMonthEndViews !== undefined ? (
                                  <div
                                    title={`Month-end locked: ${formatNumber(r.lockedMonthEndViews)} · Late views gained after close: +${formatNumber(r.lateViewsSinceClose)}`}
                                    className="truncate text-[10.5px] tabular-nums text-primary-light"
                                  >
                                    Locked {formatCompact(r.lockedMonthEndViews)}{" "}
                                    (+{formatCompact(r.lateViewsSinceClose)} late)
                                  </div>
                                ) : (
                                  <div className="truncate text-[10.5px] tabular-nums text-fg-subtle">
                                    +{formatCompact(r.viewsGained)} gained
                                  </div>
                                )}
                              </td>

                              {/* Col 4: Avg / Reel */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div className="font-semibold tabular-nums text-fg">
                                  {formatCompact(r.avgViewsPerReel)}
                                </div>
                                <div className="text-[10.5px] text-fg-subtle">
                                  per reel
                                </div>
                              </td>

                              {/* Col 5: Followers Gained */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div
                                  className={`font-bold tabular-nums ${
                                    r.followersGained === null
                                      ? "text-fg-subtle"
                                      : r.followersGained >= 0
                                        ? "text-success"
                                        : "text-danger"
                                  }`}
                                >
                                  {r.followersGained !== null
                                    ? `${r.followersGained >= 0 ? "+" : ""}${formatNumber(r.followersGained)}`
                                    : "—"}
                                  {r.followerGrowthPct !== null && (
                                    <span className="ml-1 text-[10px] font-semibold">
                                      ({r.followerGrowthPct >= 0 ? "+" : ""}
                                      {r.followerGrowthPct}%)
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[10.5px] tabular-nums text-fg-subtle">
                                  {r.followersEnd !== null
                                    ? `${formatCompact(r.followersEnd)} total`
                                    : "No snapshot"}
                                </div>
                              </td>

                              {/* Col 6: Stories Shared */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div className="font-bold tabular-nums text-fg">
                                  {formatNumber(r.storiesShared)}
                                </div>
                                <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                  {r.avgStoriesPerDay !== null
                                    ? `${r.avgStoriesPerDay}/day`
                                    : "archived"}
                                </div>
                              </td>

                              {/* Col 7: Monthly Compliance Rate */}
                              <td className="border-r border-border px-3 py-2.5 text-right">
                                <div className="font-bold tabular-nums text-fg">
                                  {formatPct(r.completionPct)}
                                </div>
                                <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                  {r.daysComplete}/{r.countableDays}d
                                </div>
                              </td>

                              {/* Col 8: Page Report Link */}
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                <Link
                                  href={`/history/report/${r.pageId}?year=${year}&month=${month}`}
                                  className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
                                >
                                  <FileBarChart2 className="h-3 w-3" />
                                  Report
                                </Link>
                              </td>
                            </tr>
                          );
                        })}
                    </Fragment>
                  );
                })}
              </tbody>

              {/* Fleet Totals Footer Row */}
              <tfoot className="glow-edge-t border-t-2 border-border-strong bg-surface-2 font-semibold text-fg">
                <tr>
                  <td className="border-r border-border px-3.5 py-2.5">
                    Total ({scopedTotals.count}{" "}
                    {scopedTotals.count === 1 ? "page" : "pages"})
                  </td>
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(scopedTotals.reelsUploaded)}
                  </td>
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    {formatCompact(scopedTotals.totalViews)}
                  </td>
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    {formatCompact(scopedTotals.avgViewsPerReel)}
                  </td>
                  <td
                    className={`border-r border-border px-3 py-2.5 text-right tabular-nums ${
                      scopedTotals.followersGained === null
                        ? "text-fg-muted"
                        : scopedTotals.followersGained >= 0
                          ? "text-success"
                          : "text-danger"
                    }`}
                  >
                    {scopedTotals.followersGained !== null
                      ? `+${formatNumber(scopedTotals.followersGained)}`
                      : "—"}
                  </td>
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(scopedTotals.storiesShared)}
                  </td>
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    {formatPct(scopedTotals.completionPct)}
                  </td>
                  <td className="px-3 py-2.5 text-right text-[10.5px] font-medium text-fg-muted">
                    {data.cycle.label}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
