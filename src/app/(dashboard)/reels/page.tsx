"use client";

import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  Film,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import { CopyLinkButton } from "@/components/ui/ReelLinkPills";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import {
  fetchJsonCached,
  getCachedJson,
} from "@/lib/cache/client-cache";
import type { ContentKind } from "@/lib/db/types";
import { downloadCsv } from "@/lib/export/csv";
import {
  extractReelShortCode,
  formatCompact,
  formatDateShort,
  formatNumber,
} from "@/lib/format";
import { getContentKindLabel } from "@/lib/metrics/media";

interface MonthlyReelRow {
  id: string;
  page_id: string;
  city_name: string;
  username: string | null;
  owner_label: string;
  media_product_type?: string;
  media_type?: string | null;
  content_kind?: ContentKind;
  posted_at: string;
  posted_date?: string;
  posted_year?: number;
  posted_month?: number;
  month_label?: string;
  permalink: string | null;
  caption: string | null;
  views: number | null;
  reach: number | null;
  likes: number | null;
  saved: number | null;
  last_snapshot_at: string | null;
}

interface PageReelSummary {
  pageId: string;
  cityName: string;
  username: string | null;
  ownerLabel: string;
  reelsPublished: number;
  monthlyViews: number | null;
  avgViewsPerReel: number | null;
  topReelViews: number | null;
  totalReach: number | null;
  totalLikes: number | null;
  totalSaved: number | null;
  noDataCount: number;
}

interface MonthlyHistoryCard {
  year: number;
  month: number;
  label: string;
  reelsCount: number;
  totalViews: number | null;
  avgViewsPerReel: number | null;
  topReelViews: number | null;
}

interface ReelsApiResponse {
  cycle: {
    label: string;
    year: number;
    month: number;
    startDateKey: string;
    endDateKey: string;
  };
  timezone: string;
  availableYears: number[];
  pages: Array<{
    id: string;
    city_name: string;
    username: string | null;
    owner_label: string;
  }>;
  perPageSummary: PageReelSummary[];
  reels: MonthlyReelRow[];
}

interface ExplorerApiResponse {
  availableYears: number[];
  monthlyHistory: MonthlyHistoryCard[];
  pageCounts: Record<string, number>;
  reels: MonthlyReelRow[];
}

type ChartMetric = "monthlyViews" | "reelsPublished" | "avgViewsPerReel";
type SortKey = "views" | "posted_at" | "reach" | "likes" | "saved" | "city_name";
type ExplorerTimeMode = "monthly" | "history";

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

export default function ReelAnalyticsPage() {
  const now = new Date();
  // Top Monthly Fleet Overview state
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [data, setData] = useState<ReelsApiResponse | null>(() =>
    getCachedJson<ReelsApiResponse>(
      `/api/reels?year=${now.getFullYear()}&month=${now.getMonth() + 1}`
    )
  );
  const [chartMetric, setChartMetric] = useState<ChartMetric>("monthlyViews");

  // Dedicated Page Reel & History Explorer state (right inside Section 2!)
  const [explorerPageId, setExplorerPageId] = useState<string>(""); // "" = All Pages
  const [explorerMode, setExplorerMode] = useState<ExplorerTimeMode>("monthly");
  const [explorerYear, setExplorerYear] = useState<string>(
    String(now.getFullYear())
  );
  const [explorerMonth, setExplorerMonth] = useState<string>(
    String(now.getMonth() + 1)
  );
  const [explorerQuery, setExplorerQuery] = useState("");
  const [contentTypeFilter, setContentTypeFilter] = useState<
    "all" | ContentKind
  >("all");
  const [sortKey, setSortKey] = useState<SortKey>("views");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [pageSize, setPageSize] = useState(50);
  const [currentPage, setCurrentPage] = useState(1);

  const [explorerData, setExplorerData] = useState<ExplorerApiResponse | null>(
    null
  );
  const [explorerLoading, setExplorerLoading] = useState(false);

  const explorerRef = useRef<HTMLElement>(null);

  // Load Top Monthly Fleet Overview
  const loadMonthly = useCallback(async () => {
    const url = `/api/reels?year=${year}&month=${month}`;
    const cached = getCachedJson<ReelsApiResponse>(url);
    if (cached) setData(cached);
    try {
      setData(await fetchJsonCached<ReelsApiResponse>(url, { staleMs: 30_000 }));
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    }
  }, [year, month]);

  useEffect(() => {
    loadMonthly();
  }, [loadMonthly]);

  // Load Inline Page & History Explorer
  const loadExplorer = useCallback(async () => {
    const qs = new URLSearchParams({ scope: "history" });
    if (explorerPageId) qs.set("explorerPageId", explorerPageId);
    if (explorerMode === "monthly") {
      if (explorerYear) qs.set("explorerYear", explorerYear);
      if (explorerMonth) qs.set("explorerMonth", explorerMonth);
    } else {
      // Full History mode: optional year filter, all months
      if (explorerYear) qs.set("explorerYear", explorerYear);
    }
    const url = `/api/reels?${qs.toString()}`;
    const cached = getCachedJson<ExplorerApiResponse>(url);
    if (cached) {
      setExplorerData(cached);
    } else {
      setExplorerLoading(true);
    }
    try {
      setExplorerData(
        await fetchJsonCached<ExplorerApiResponse>(url, { staleMs: 30_000 })
      );
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    } finally {
      setExplorerLoading(false);
    }
  }, [explorerPageId, explorerMode, explorerYear, explorerMonth]);

  useEffect(() => {
    loadExplorer();
  }, [loadExplorer]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    explorerPageId,
    explorerMode,
    explorerYear,
    explorerMonth,
    explorerQuery,
    contentTypeFilter,
    sortKey,
    sortDir,
    pageSize,
  ]);

  const shiftTopMonth = (delta: number) => {
    let nextM = month + delta;
    let nextY = year;
    if (nextM < 1) {
      nextM = 12;
      nextY -= 1;
    } else if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    setMonth(nextM);
    setYear(nextY);
    // Keep Explorer synced when in monthly mode
    if (explorerMode === "monthly") {
      setExplorerMonth(String(nextM));
      setExplorerYear(String(nextY));
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir(key === "city_name" ? "asc" : "desc");
    }
  };

  // Top KPI totals for active selected month across ALL pages
  const topMonthlyKpis = useMemo(() => {
    if (!data) return null;
    let viewsSum = 0;
    let viewsCount = 0;
    let reachSum = 0;
    let hasReach = false;
    let likesSum = 0;
    let hasLikes = false;
    let savedSum = 0;
    let hasSaved = false;
    let topViews: number | null = null;

    for (const r of data.reels) {
      if (r.views !== null) {
        viewsSum += r.views;
        viewsCount++;
        if (topViews === null || r.views > topViews) topViews = r.views;
      }
      if (r.reach !== null) {
        reachSum += r.reach;
        hasReach = true;
      }
      if (r.likes !== null) {
        likesSum += r.likes;
        hasLikes = true;
      }
      if (r.saved !== null) {
        savedSum += r.saved;
        hasSaved = true;
      }
    }

    const monthlyViews = viewsCount > 0 ? viewsSum : null;
    const avgPerReel =
      monthlyViews !== null && viewsCount > 0
        ? Math.round(monthlyViews / viewsCount)
        : null;
    const pageCount = data.pages.length;

    return {
      monthlyViews,
      reelsCount: data.reels.length,
      avgPerReel,
      topViews,
      totalReach: hasReach ? reachSum : null,
      totalLikes: hasLikes ? likesSum : null,
      totalSaved: hasSaved ? savedSum : null,
      pageCount,
      avgReelsPerPage:
        pageCount > 0
          ? Math.round((data.reels.length / pageCount) * 10) / 10
          : 0,
    };
  }, [data]);

  // Format counts + filtered & sorted explorer content (Reels, Carousels & Posts)
  const explorerTypeCounts = useMemo(() => {
    const base = explorerData?.reels ?? [];
    const counts = { all: base.length, reel: 0, carousel: 0, post: 0 };
    for (const r of base) {
      counts[r.content_kind ?? "reel"]++;
    }
    return counts;
  }, [explorerData]);

  const explorerReels = useMemo(() => {
    const list = explorerData?.reels ?? [];
    const byType =
      contentTypeFilter === "all"
        ? list
        : list.filter((r) => (r.content_kind ?? "reel") === contentTypeFilter);
    const q = explorerQuery.trim().toLowerCase();
    const filtered = !q
      ? byType
      : byType.filter(
          (r) =>
            (r.caption || "").toLowerCase().includes(q) ||
            r.city_name.toLowerCase().includes(q) ||
            (r.username || "").toLowerCase().includes(q) ||
            (r.permalink || "").toLowerCase().includes(q) ||
            getContentKindLabel(r.content_kind ?? "reel")
              .toLowerCase()
              .includes(q)
        );
    const mul = sortDir === "desc" ? -1 : 1;
    return [...filtered].sort((a, b) => {
      if (sortKey === "posted_at") {
        return (
          (new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()) *
          mul
        );
      }
      if (sortKey === "city_name") {
        return a.city_name.localeCompare(b.city_name) * mul;
      }
      const va = a[sortKey];
      const vb = b[sortKey];
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * mul;
    });
  }, [explorerData, contentTypeFilter, explorerQuery, sortKey, sortDir]);

  // Inline KPI summary for the Explorer's active page + month/history filter
  const explorerStats = useMemo(() => {
    let viewsSum = 0;
    let viewsCount = 0;
    let topViews: number | null = null;
    for (const r of explorerReels) {
      if (r.views !== null) {
        viewsSum += r.views;
        viewsCount++;
        if (topViews === null || r.views > topViews) topViews = r.views;
      }
    }
    return {
      reels: explorerReels.length,
      views: viewsCount > 0 ? viewsSum : null,
      avg: viewsCount > 0 ? Math.round(viewsSum / viewsCount) : null,
      top: topViews,
    };
  }, [explorerReels]);

  const handleExportExplorerCsv = () => {
    if (!data) return;
    const selectedPage = data.pages.find((p) => p.id === explorerPageId);
    const scopeTag =
      explorerMode === "history"
        ? explorerYear
          ? `history-${explorerYear}`
          : "full-history"
        : `${explorerYear || year}-${String(Number(explorerMonth || month)).padStart(2, "0")}`;
    const pageTag = selectedPage
      ? selectedPage.city_name.toLowerCase().replace(/\s+/g, "-")
      : "all-pages";

    const headers = [
      "Month",
      "Posted Date",
      "Content Type",
      "Page",
      "Username",
      "Caption",
      "Live Content Link",
      "Views",
      "Reach",
      "Likes",
      "Saved",
    ];
    const lines = explorerReels.map((r) => [
      r.month_label || "",
      r.posted_date || r.posted_at.slice(0, 10),
      getContentKindLabel(r.content_kind ?? "reel"),
      r.city_name,
      r.username ? `@${r.username}` : "",
      r.caption || "",
      r.permalink || "",
      r.views ?? "",
      r.reach ?? "",
      r.likes ?? "",
      r.saved ?? "",
    ]);
    const summaryRow = [
      "Total",
      `${explorerReels.length} items`,
      "—",
      selectedPage ? selectedPage.city_name : "All Pages",
      "",
      "",
      "",
      explorerStats.views ?? "",
      explorerReels.reduce((s, r) => s + (r.reach ?? 0), 0),
      explorerReels.reduce((s, r) => s + (r.likes ?? 0), 0),
      explorerReels.reduce((s, r) => s + (r.saved ?? 0), 0),
    ];
    downloadCsv({
      filename: `clubx-tracker-content-${pageTag}-${scopeTag}.csv`,
      headers,
      rows: lines,
      summaryRow,
      toastMessage: `Exported Content History CSV (${explorerReels.length} items)`,
    });
  };

  if (!data || !topMonthlyKpis) return <PageSkeleton />;

  const years = Array.from(
    new Set([
      ...(data.availableYears ?? []),
      now.getFullYear() - 1,
      now.getFullYear(),
      now.getFullYear() + 1,
    ])
  ).sort((a, b) => b - a);

  const chartData = [...data.perPageSummary]
    .sort((a, b) => {
      if (chartMetric === "reelsPublished") {
        return b.reelsPublished - a.reelsPublished;
      }
      if (chartMetric === "avgViewsPerReel") {
        return (b.avgViewsPerReel ?? -1) - (a.avgViewsPerReel ?? -1);
      }
      return (b.monthlyViews ?? -1) - (a.monthlyViews ?? -1);
    })
    .map((sec) => ({
      pageId: sec.pageId,
      cityName: sec.cityName,
      value:
        chartMetric === "reelsPublished"
          ? sec.reelsPublished
          : chartMetric === "avgViewsPerReel"
            ? sec.avgViewsPerReel ?? 0
            : sec.monthlyViews ?? 0,
    }));

  const hasChartData = chartData.some((d) => d.value > 0);

  const chartMeta: Record<
    ChartMetric,
    { title: string; subtitle: string; color: string; unit: string }
  > = {
    monthlyViews: {
      title: `Monthly Reel Views — All Pages (${data.cycle.label})`,
      subtitle: `Click any bar to inspect that page's monthly & historical reels below`,
      color: "var(--primary)",
      unit: "Monthly Views",
    },
    reelsPublished: {
      title: `Reels Published — All Pages (${data.cycle.label})`,
      subtitle: `Total reels uploaded per page in ${data.cycle.label} · click a bar to filter below`,
      color: "var(--primary)",
      unit: "Reels Published",
    },
    avgViewsPerReel: {
      title: `Average Views per Reel — All Pages (${data.cycle.label})`,
      subtitle: `Average views per tracked reel in ${data.cycle.label} · click a bar to filter below`,
      color: "var(--primary)",
      unit: "Avg Views / Reel",
    },
  };

  const activeChart = chartMeta[chartMetric];
  const selectedPageObj = data.pages.find((p) => p.id === explorerPageId);
  const explorerScopeLabel =
    explorerMode === "history"
      ? explorerYear
        ? `Full History · ${explorerYear}`
        : "Full History · All Years"
      : `${MONTHS[Math.max(0, Number(explorerMonth || month) - 1)]} ${explorerYear || year}`;

  const hasExplorerFilters =
    explorerPageId !== "" ||
    explorerMode === "history" ||
    explorerMonth !== String(month) ||
    explorerYear !== String(year) ||
    contentTypeFilter !== "all" ||
    explorerQuery.trim() !== "";

  const resetExplorer = () => {
    setExplorerPageId("");
    setExplorerMode("monthly");
    setExplorerYear(String(year));
    setExplorerMonth(String(month));
    setContentTypeFilter("all");
    setExplorerQuery("");
    setSortKey("views");
    setSortDir("desc");
  };

  const totalPagesFlat = Math.max(1, Math.ceil(explorerReels.length / pageSize));
  const paginatedReels = explorerReels.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  return (
    <div className="space-y-5">
      {/* 1. Header + Top Monthly Switcher (unified 64px top navbar) */}
      <PageHeaderBar
        title="Reel Analytics"
        badges={
          <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-fg-muted">
            {data.cycle.label}
          </span>
        }
        subtitle={`Monthly performance across ${data.pages.length} ${data.pages.length === 1 ? "page" : "pages"} (${data.cycle.startDateKey} to ${data.cycle.endDateKey}) · "—" means no API view data yet`}
        actions={
          <div className="glow-border glow-1 inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => shiftTopMonth(-1)}
              aria-label="Previous month"
              className="btn-secondary-dark rounded-md p-1"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <select
              value={month}
              aria-label="Overview Month"
              onChange={(e) => {
                const m = Number(e.target.value);
                setMonth(m);
                if (explorerMode === "monthly") setExplorerMonth(String(m));
              }}
              className="cursor-pointer bg-transparent pl-1.5 pr-0.5 py-1 text-xs font-semibold text-fg focus:outline-none"
            >
              {MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={year}
              aria-label="Overview Year"
              onChange={(e) => {
                const y = Number(e.target.value);
                setYear(y);
                if (explorerMode === "monthly") setExplorerYear(String(y));
              }}
              className="cursor-pointer bg-transparent pl-0.5 pr-1.5 py-1 text-xs font-semibold tabular-nums text-fg focus:outline-none"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => shiftTopMonth(1)}
              aria-label="Next month"
              className="btn-secondary-dark rounded-md p-1"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      />

      {/* 2. 4 Plain-English Monthly Fleet KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label={`Monthly Views (${data.cycle.label})`}
          value={formatCompact(topMonthlyKpis.monthlyViews)}
          subtext={
            topMonthlyKpis.monthlyViews !== null
              ? `Across ${formatNumber(topMonthlyKpis.reelsCount)} reels published`
              : "No insight view data in this month"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Reels Published"
          value={formatNumber(topMonthlyKpis.reelsCount)}
          subtext={`Across ${topMonthlyKpis.pageCount} pages · ${topMonthlyKpis.avgReelsPerPage}/page`}
          tone="default"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Avg. Views / Reel"
          value={formatCompact(topMonthlyKpis.avgPerReel)}
          subtext={
            topMonthlyKpis.topViews !== null
              ? `Best reel: ${formatCompact(topMonthlyKpis.topViews)} views`
              : "Awaiting views data"
          }
          tone="success"
          icon={<Sparkles className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Total Reach"
          value={formatCompact(topMonthlyKpis.totalReach)}
          subtext={`${formatCompact(topMonthlyKpis.totalLikes)} likes · ${formatCompact(topMonthlyKpis.totalSaved)} saved`}
          tone="default"
          icon={<Eye className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Section 1 (Full Width): All Pages Monthly Comparison Graph */}
      <section className="card-surface p-5">
        <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-sm font-bold text-fg">
              {activeChart.title}
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              {activeChart.subtitle}
            </p>
          </div>

          <div className="seg-group inline-flex self-start sm:self-auto text-[11px]">
            {(
              [
                { id: "monthlyViews", label: "Monthly Views" },
                { id: "reelsPublished", label: "Reels Published" },
                { id: "avgViewsPerReel", label: "Avg / Reel" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChartMetric(tab.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors duration-150 ${
                  chartMetric === tab.id ? "seg-item-active" : "seg-item"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <div
            className="h-[310px]"
            style={{
              minWidth:
                hasChartData && chartData.length > 20
                  ? `${chartData.length * 54}px`
                  : "100%",
            }}
          >
            {!hasChartData ? (
              <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                No {activeChart.unit.toLowerCase()} data recorded for {data.cycle.label} yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  key={`${year}-${month}-${chartMetric}-${chartData.length}`}
                  data={chartData}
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
                    height={56}
                    tick={{
                      fontSize: 11,
                      fill: "var(--text-muted)",
                      fontWeight: 500,
                    }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                    tickFormatter={(v) =>
                      chartMetric === "reelsPublished"
                        ? String(v)
                        : formatCompact(Number(v))
                    }
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--primary-soft)" }}
                    formatter={(v) => [
                      formatNumber(Number(v)),
                      activeChart.unit,
                    ]}
                    contentStyle={{
                      backgroundColor: "var(--surface-3)",
                      borderRadius: 10,
                      border: "1px solid var(--border-strong)",
                      color: "var(--text)",
                      fontSize: 11.5,
                      boxShadow: "var(--glow-halo-sm)",
                    }}
                    labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                    itemStyle={{ color: "var(--text-muted)" }}
                  />
                  <Bar
                    dataKey="value"
                    fill={activeChart.color}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={36}
                    isAnimationActive={false}
                    style={{ cursor: "pointer" }}
                    onClick={(entry) => {
                      const pid = (entry as unknown as { pageId?: string })
                        ?.pageId;
                      if (pid) {
                        setExplorerPageId(pid);
                        explorerRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        });
                      }
                    }}
                  >
                    <LabelList
                      dataKey="value"
                      position="top"
                      offset={6}
                      formatter={(v) =>
                        chartMetric === "reelsPublished"
                          ? String(v)
                          : Number(v) > 0
                            ? formatCompact(Number(v))
                            : ""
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
            )}
          </div>
        </div>
      </section>

      {/* 4. Section 2: Simplified Page Reel Links & Monthly/History Explorer */}
      <section ref={explorerRef} className="card-surface overflow-hidden">
        {/* Clean Single Header */}
        <div className="glow-edge-b flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2 px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="font-display text-sm font-bold text-fg">
              {selectedPageObj
                ? `${selectedPageObj.city_name} — Reels, Carousels & Posts`
                : "All Pages — Reels, Carousels & Posts"}
            </h2>
            <span className="text-xs tabular-nums text-fg-muted">
              <strong className="font-semibold text-fg">
                {formatNumber(explorerStats.reels)}
              </strong>{" "}
              items &middot;{" "}
              <strong className="font-semibold text-primary-light">
                {formatCompact(explorerStats.views)}
              </strong>{" "}
              views
              {explorerStats.avg !== null && (
                <>
                  {" "}
                  &middot; {formatCompact(explorerStats.avg)}/item
                </>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={handleExportExplorerCsv}
            className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>

        {/* Single Clean Filter Row (Page + Month + Year + Search + Sort) */}
        <div className="glow-edge-b flex flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-2.5">
          <select
            value={explorerPageId}
            aria-label="Filter by Page"
            onChange={(e) => setExplorerPageId(e.target.value)}
            className={`input-dark rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
              explorerPageId ? "ring-1 ring-primary" : ""
            }`}
          >
            <option value="">All Pages ({data.pages.length})</option>
            {data.pages.map((p) => {
              const cnt = explorerData?.pageCounts?.[p.id];
              return (
                <option key={p.id} value={p.id}>
                  {p.city_name}
                  {cnt !== undefined ? ` (${cnt})` : ""}
                </option>
              );
            })}
          </select>

          <select
            value={explorerMode === "history" ? "" : explorerMonth}
            aria-label="Filter by Month"
            onChange={(e) => {
              const val = e.target.value;
              if (!val) {
                setExplorerMode("history");
              } else {
                setExplorerMode("monthly");
                setExplorerMonth(val);
                if (!explorerYear) setExplorerYear(String(year));
              }
            }}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="">All Months (History)</option>
            {MONTHS.map((m, idx) => (
              <option key={m} value={String(idx + 1)}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={explorerYear}
            aria-label="Filter by Year"
            onChange={(e) => {
              const val = e.target.value;
              setExplorerYear(val);
              if (!val) setExplorerMode("history");
            }}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium tabular-nums"
          >
            <option value="">All Years</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>

          <div className="seg-group inline-flex items-center rounded-lg p-0.5 text-[11px]">
            {(
              [
                { id: "all", label: `All (${explorerTypeCounts.all})` },
                { id: "reel", label: `Reels (${explorerTypeCounts.reel})` },
                {
                  id: "carousel",
                  label: `Carousels (${explorerTypeCounts.carousel})`,
                },
                { id: "post", label: `Posts (${explorerTypeCounts.post})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setContentTypeFilter(opt.id)}
                className={`rounded-md px-2 py-1 font-medium tabular-nums transition-colors duration-150 ${
                  contentTypeFilter === opt.id
                    ? "seg-item-active"
                    : "seg-item"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={explorerQuery}
              onChange={(e) => setExplorerQuery(e.target.value)}
              placeholder="Search caption, page, or reel code..."
              className="input-dark w-full rounded-lg py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          <select
            value={sortKey}
            aria-label="Sort Reels"
            onChange={(e) => {
              const next = e.target.value as SortKey;
              setSortKey(next);
              setSortDir(next === "city_name" ? "asc" : "desc");
            }}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="views">Sort: Highest Views</option>
            <option value="posted_at">Sort: Newest First</option>
            <option value="reach">Sort: Most Reach</option>
            <option value="likes">Sort: Most Likes</option>
            <option value="saved">Sort: Most Saved</option>
            <option value="city_name">Sort: Page A–Z</option>
          </select>

          {hasExplorerFilters && (
            <button
              type="button"
              onClick={resetExplorer}
              className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
            >
              <X className="h-3.5 w-3.5" /> Reset
            </button>
          )}
        </div>

        {/* Compact Single-Line Monthly History Ribbon */}
        {explorerData && explorerData.monthlyHistory.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-2 px-4 py-2 text-[11.5px]">
            <span className="mr-1 text-[10.5px] font-bold uppercase tracking-wider text-fg-subtle">
              History:
            </span>
            <button
              type="button"
              onClick={() => setExplorerMode("history")}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 tabular-nums transition-colors duration-150 ${
                explorerMode === "history"
                  ? "chip-filter-active font-semibold"
                  : "chip-filter font-medium"
              }`}
            >
              <span>All Months</span>
              <span
                className={
                  explorerMode === "history"
                    ? "text-on-accent-muted"
                    : "text-primary-light font-semibold"
                }
              >
                {formatCompact(
                  explorerData.monthlyHistory.some((m) => m.totalViews !== null)
                    ? explorerData.monthlyHistory.reduce(
                        (s, m) => s + (m.totalViews ?? 0),
                        0
                      )
                    : null
                )}
              </span>
              <span
                className={
                  explorerMode === "history"
                    ? "text-on-accent-muted"
                    : "text-fg-subtle"
                }
              >
                (
                {formatNumber(
                  explorerData.monthlyHistory.reduce(
                    (s, m) => s + m.reelsCount,
                    0
                  )
                )}
                )
              </span>
            </button>

            {explorerData.monthlyHistory.map((m) => {
              const isSelectedMonth =
                explorerMode === "monthly" &&
                Number(explorerYear) === m.year &&
                Number(explorerMonth) === m.month;
              return (
                <button
                  key={`${m.year}-${m.month}`}
                  type="button"
                  onClick={() => {
                    setExplorerMode("monthly");
                    setExplorerYear(String(m.year));
                    setExplorerMonth(String(m.month));
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 tabular-nums transition-colors duration-150 ${
                    isSelectedMonth
                      ? "chip-filter-active font-semibold"
                      : "chip-filter font-medium"
                  }`}
                >
                  <span>{m.label}</span>
                  <span
                    className={
                      isSelectedMonth
                        ? "text-on-accent-muted"
                        : "text-primary-light font-semibold"
                    }
                  >
                    {formatCompact(m.totalViews)}
                  </span>
                  <span
                    className={
                      isSelectedMonth ? "text-on-accent-muted" : "text-fg-subtle"
                    }
                  >
                    ({m.reelsCount})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Reel Links & Analytics Table */}
        {explorerLoading && !explorerData ? (
          <div className="p-8 text-center text-xs text-fg-muted">
            Loading reels...
          </div>
        ) : explorerReels.length === 0 ? (
          <div className="p-8">
            <EmptyState
              icon={<Film className="h-4 w-4" />}
              title={`No reels found for ${explorerScopeLabel}`}
              description="Try choosing another page, month, year, or switching to Full History."
              action={
                <button
                  type="button"
                  onClick={resetExplorer}
                  className="btn-secondary-dark rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  Reset Filters
                </button>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                    {!explorerPageId && (
                      <th className="px-4 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("city_name")}
                          className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                        >
                          Page
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                    )}
                    <th className="px-4 py-2.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => toggleSort("posted_at")}
                        className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                      >
                        Date
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Type</th>
                    <th className="px-3 py-2.5">Caption</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">
                      Live Content Link
                    </th>
                    {(
                      [
                        { key: "views", label: "Views" },
                        { key: "reach", label: "Reach" },
                        { key: "likes", label: "Likes" },
                        { key: "saved", label: "Saved" },
                      ] as const
                    ).map((col) => (
                      <th
                        key={col.key}
                        className={`${col.key === "saved" ? "px-4" : "px-3"} py-2.5 text-right whitespace-nowrap`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                        >
                          {col.label}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {paginatedReels.map((r) => (
                    <tr
                      key={r.id}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      {!explorerPageId && (
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setExplorerPageId(r.page_id)}
                            title={`Filter to ${r.city_name}`}
                            className="font-semibold text-fg transition-colors duration-150 hover:text-primary-light hover:underline text-left"
                          >
                            {r.city_name}
                          </button>
                        </td>
                      )}
                      <td className="px-4 py-2.5 whitespace-nowrap tabular-nums text-fg-muted">
                        {formatDateShort(r.posted_at)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {(() => {
                          const kind = r.content_kind ?? "reel";
                          const label = getContentKindLabel(kind);
                          const badgeCls =
                            kind === "reel"
                              ? "border-primary-border bg-primary-soft text-primary-light"
                              : "border-info-border bg-info-soft text-info";
                          return (
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${badgeCls}`}
                            >
                              {label}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="max-w-xs px-3 py-2.5 truncate text-fg">
                        {r.caption || "(No caption)"}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {r.permalink ? (
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={r.permalink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold transition-colors duration-150 ${
                                (r.content_kind ?? "reel") === "reel"
                                  ? "border-primary-border bg-primary-soft text-primary-light hover:bg-primary hover:text-on-accent"
                                  : "border-info-border bg-info-soft text-info hover:border-info hover:text-fg"
                              }`}
                            >
                              <span>
                                {getContentKindLabel(r.content_kind ?? "reel")}
                              </span>
                              <span className="font-mono text-[10px]">
                                /{extractReelShortCode(r.permalink, r.id)}
                              </span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                            <CopyLinkButton url={r.permalink} />
                          </div>
                        ) : (
                          <span className="text-fg-subtle">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-bold tabular-nums text-fg">
                        {formatNumber(r.views)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.reach)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.likes)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-fg-muted">
                        {formatNumber(r.saved)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Clean Pagination Bar */}
            <div className="glow-edge-t flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-2 px-4 py-2.5 text-xs text-fg-muted">
              <div className="flex items-center gap-2">
                <span>
                  Showing{" "}
                  <strong className="text-fg">
                    {(currentPage - 1) * pageSize + 1}
                  </strong>
                  –
                  <strong className="text-fg">
                    {Math.min(currentPage * pageSize, explorerReels.length)}
                  </strong>{" "}
                  of{" "}
                  <strong className="text-fg">
                    {formatNumber(explorerReels.length)}
                  </strong>{" "}
                  reels
                </span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="input-dark rounded px-1.5 py-0.5 text-[11px]"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
                {selectedPageObj && (
                  <Link
                    href={`/pages/${selectedPageObj.id}`}
                    className="ml-2 font-semibold text-primary-light transition-colors duration-150 hover:underline"
                  >
                    Open {selectedPageObj.city_name} Weekly Report &rarr;
                  </Link>
                )}
              </div>

              {explorerReels.length > pageSize && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => p - 1)}
                    className="btn-secondary-dark rounded-md px-2.5 py-1 text-xs font-medium"
                  >
                    Previous
                  </button>
                  <span className="tabular-nums text-[11px] text-fg-subtle">
                    {currentPage} / {totalPagesFlat}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPagesFlat}
                    onClick={() => setCurrentPage((p) => p + 1)}
                    className="btn-secondary-dark rounded-md px-2.5 py-1 text-xs font-medium"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
