"use client";

import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Download,
  Film,
  Lock,
  Radio,
  ShieldCheck,
  TrendingUp,
  UserPlus,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { MetricCard } from "@/components/ui/MetricCard";
import { PageSkeleton } from "@/components/ui/Skeleton";
import { formatCompact, formatNumber, formatPct } from "@/lib/format";

interface MonthAggregate {
  status: "locked" | "live" | "empty";
  reelsPublished: number;
  storiesPublished: number;
  reelViews: number | null;
  viewsGained: number | null;
  lateViewsFromOlderReels: number | null;
  followersGained: number | null;
  completionPct: number | null;
  daysComplete: number;
  countableDays: number;
}

interface YoyMonthRow {
  month: number;
  label: string;
  primary: MonthAggregate;
  compare: MonthAggregate;
  viewsYoyPct: number | null;
  gainedYoyPct: number | null;
  reelsYoyPct: number | null;
  followersYoyPct: number | null;
}

interface YoyPageRow {
  pageId: string;
  cityName: string;
  username: string | null;
  ownerLabel: string;
  primary: MonthAggregate;
  compare: MonthAggregate;
  viewsYoyPct: number | null;
  gainedYoyPct: number | null;
  reelsYoyPct: number | null;
  followersYoyPct: number | null;
}

interface YoyApiResponse {
  year: number;
  compareYear: number;
  availableYears: number[];
  selectedPageId: string;
  activeMonth: { year: number; month: number };
  pages: Array<{ id: string; city_name: string; username: string | null }>;
  totals: {
    primary: MonthAggregate & {
      lockedMonths: number;
      liveMonths: number;
      monthsWithData: number;
    };
    compare: MonthAggregate & {
      lockedMonths: number;
      liveMonths: number;
      monthsWithData: number;
    };
    viewsYoyPct: number | null;
    gainedYoyPct: number | null;
    reelsYoyPct: number | null;
    followersYoyPct: number | null;
    storiesYoyPct: number | null;
  };
  months: YoyMonthRow[];
  perPage: YoyPageRow[];
}

type YoyChartMetric =
  | "reelViews"
  | "viewsGained"
  | "reelsPublished"
  | "followersGained";
type YoyTableTab = "months" | "pages";
type PageSortKey =
  | "primaryViews"
  | "compareViews"
  | "viewsYoyPct"
  | "viewsGained"
  | "reels"
  | "followers"
  | "sla"
  | "cityName";

function YoyBadge({ pct }: { pct: number | null }) {
  if (pct === null) {
    return <span className="text-fg-muted">—</span>;
  }
  const positive = pct >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${
        positive ? "text-success" : "text-danger"
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" />
      ) : (
        <ArrowDownRight className="h-3 w-3" />
      )}
      {positive ? "+" : ""}
      {pct.toFixed(1)}%
    </span>
  );
}

export function YoyComparisonPanel({
  initialYear,
  onOpenMonth,
}: {
  initialYear: number;
  onOpenMonth: (year: number, month: number) => void;
}) {
  const [year, setYear] = useState(initialYear);
  const [compareYear, setCompareYear] = useState(initialYear - 1);
  const [pageId, setPageId] = useState("");
  const [chartMetric, setChartMetric] = useState<YoyChartMetric>("reelViews");
  const [tableTab, setTableTab] = useState<YoyTableTab>("months");
  const [pageSortKey, setPageSortKey] = useState<PageSortKey>("primaryViews");
  const [pageSortDir, setPageSortDir] = useState<"asc" | "desc">("desc");

  const [data, setData] = useState<YoyApiResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const qs = new URLSearchParams({
      year: String(year),
      compareYear: String(compareYear),
    });
    if (pageId) qs.set("pageId", pageId);
    fetch(`/api/monthly-views/yoy?${qs.toString()}`, { cache: "no-store" })
      .then((r) => {
        if (r.status === 401) {
          window.location.href = "/login";
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then((d: YoyApiResponse | null) => {
        if (d && Array.isArray(d.months)) setData(d);
      })
      .finally(() => setLoading(false));
  }, [year, compareYear, pageId]);

  const sortedPerPage = useMemo(() => {
    if (!data) return [];
    const mul = pageSortDir === "desc" ? -1 : 1;
    const getVal = (r: YoyPageRow): number | null => {
      switch (pageSortKey) {
        case "primaryViews":
          return r.primary.reelViews;
        case "compareViews":
          return r.compare.reelViews;
        case "viewsYoyPct":
          return r.viewsYoyPct;
        case "viewsGained":
          return r.primary.viewsGained;
        case "reels":
          return r.primary.reelsPublished;
        case "followers":
          return r.primary.followersGained;
        case "sla":
          return r.primary.completionPct;
        default:
          return null;
      }
    };
    return [...data.perPage].sort((a, b) => {
      if (pageSortKey === "cityName") {
        return a.cityName.localeCompare(b.cityName) * mul;
      }
      const va = getVal(a);
      const vb = getVal(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * mul;
    });
  }, [data, pageSortKey, pageSortDir]);

  const togglePageSort = (key: PageSortKey) => {
    if (pageSortKey === key) {
      setPageSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setPageSortKey(key);
      setPageSortDir(key === "cityName" ? "asc" : "desc");
    }
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const selectedPageObj = data.pages.find((p) => p.id === pageId);
  const scopeLabel = selectedPageObj
    ? selectedPageObj.city_name
    : `All ${data.pages.length} Pages`;

  const metricMeta: Record<
    YoyChartMetric,
    { label: string; isCount?: boolean }
  > = {
    reelViews: { label: "Month-End Reel Views" },
    viewsGained: { label: "Views Gained (incl. older reels)" },
    reelsPublished: { label: "Reels Published", isCount: true },
    followersGained: { label: "Followers Gained" },
  };

  const chartData = data.months.map((m) => ({
    month: m.month,
    label: m.label,
    primary:
      chartMetric === "reelsPublished"
        ? m.primary.reelsPublished
        : (m.primary[chartMetric] ?? 0),
    compare:
      chartMetric === "reelsPublished"
        ? m.compare.reelsPublished
        : (m.compare[chartMetric] ?? 0),
  }));

  const hasChartData = chartData.some((d) => d.primary > 0 || d.compare > 0);

  const handleExportCsv = () => {
    const headers = [
      "Scope",
      "Month",
      "Status",
      `${data.compareYear} Reel Views`,
      `${data.year} Reel Views`,
      "Views YoY %",
      `${data.year} Views Gained (incl. older)`,
      `${data.year} Late Views from Older Reels`,
      `${data.compareYear} Reels`,
      `${data.year} Reels`,
      `${data.compareYear} Followers Gained`,
      `${data.year} Followers Gained`,
      `${data.year} Stories`,
      `${data.year} SLA %`,
    ];
    const rows = data.months.map((m) => [
      scopeLabel,
      m.label,
      m.primary.status,
      m.compare.reelViews ?? "",
      m.primary.reelViews ?? "",
      m.viewsYoyPct !== null ? `${m.viewsYoyPct}%` : "",
      m.primary.viewsGained ?? "",
      m.primary.lateViewsFromOlderReels ?? "",
      m.compare.reelsPublished,
      m.primary.reelsPublished,
      m.compare.followersGained ?? "",
      m.primary.followersGained ?? "",
      m.primary.storiesPublished,
      m.primary.completionPct !== null ? `${m.primary.completionPct}%` : "",
    ]);
    const csv = [headers, ...rows]
      .map((line) =>
        line.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")
      )
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clubx-tracker-yoy-${data.year}-vs-${data.compareYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatDeltaBadge = (pct: number | null) =>
    pct !== null ? `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% YoY` : undefined;

  return (
    <div className="space-y-4">
      {/* 1. Clean Single-Row YoY Controls Bar */}
      <div className="card-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted">
            <select
              value={year}
              aria-label="Primary Year"
              onChange={(e) => {
                const nextY = Number(e.target.value);
                setYear(nextY);
                if (nextY === compareYear) setCompareYear(nextY - 1);
              }}
              className="input-dark rounded-lg border-primary-border bg-primary-soft px-2.5 py-1.5 text-xs font-semibold tabular-nums text-primary-light"
            >
              {data.availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
              vs
            </span>
            <select
              value={compareYear}
              aria-label="Compare Year"
              onChange={(e) => setCompareYear(Number(e.target.value))}
              className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums"
            >
              {data.availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <select
            value={pageId}
            aria-label="Filter YoY by Page"
            onChange={(e) => setPageId(e.target.value)}
            className={`input-dark rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
              pageId ? "border-primary-border bg-primary-soft text-primary-light" : ""
            }`}
          >
            <option value="">All Pages ({data.pages.length})</option>
            {data.pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.city_name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="seg-group inline-flex text-[11px]">
            {(
              [
                { id: "reelViews", label: "Reel Views" },
                { id: "viewsGained", label: "Views Gained" },
                { id: "reelsPublished", label: "Reels" },
                { id: "followersGained", label: "Followers" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setChartMetric(opt.id)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  chartMetric === opt.id ? "seg-item-active" : "seg-item"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Subtle Permanent Archive & Round-Robin Sync Note */}
      <div className="glow-border glow-1 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2 px-3.5 py-2 text-[11.5px] text-fg-muted">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span>
            <strong className="font-semibold text-fg">Locked Archive:</strong>{" "}
            Closed months freeze Month-End Views for fair {data.year} vs{" "}
            {data.compareYear} comparison; older reels keep syncing late views
            into Views Gained.
          </span>
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-fg-subtle">
          {data.totals.primary.lockedMonths} locked &middot;{" "}
          {data.totals.primary.liveMonths} live in {data.year}
        </span>
      </div>

      {/* 2. 4 Full-Year YoY KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label={`${data.year} Reel Views`}
          value={formatCompact(data.totals.primary.reelViews)}
          badge={formatDeltaBadge(data.totals.viewsYoyPct)}
          subtext={`vs ${data.compareYear}: ${formatCompact(data.totals.compare.reelViews)} (locked month-end)`}
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label={`${data.year} Views Gained`}
          value={formatCompact(data.totals.primary.viewsGained)}
          badge={formatDeltaBadge(data.totals.gainedYoyPct)}
          subtext={
            data.totals.primary.lateViewsFromOlderReels !== null
              ? `+${formatCompact(data.totals.primary.lateViewsFromOlderReels)} late views on older reels`
              : `vs ${data.compareYear}: ${formatCompact(data.totals.compare.viewsGained)}`
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label={`${data.year} Reels Published`}
          value={formatNumber(data.totals.primary.reelsPublished)}
          badge={formatDeltaBadge(data.totals.reelsYoyPct)}
          subtext={`vs ${data.compareYear}: ${formatNumber(data.totals.compare.reelsPublished)} reels · ${formatNumber(data.totals.primary.storiesPublished)} stories`}
          tone="default"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label={`${data.year} Followers Gained`}
          value={
            data.totals.primary.followersGained !== null
              ? `${data.totals.primary.followersGained >= 0 ? "+" : ""}${formatCompact(data.totals.primary.followersGained)}`
              : "—"
          }
          badge={formatDeltaBadge(data.totals.followersYoyPct)}
          subtext={`vs ${data.compareYear}: ${data.totals.compare.followersGained !== null ? `+${formatCompact(data.totals.compare.followersGained)}` : "—"} · SLA ${formatPct(data.totals.primary.completionPct)}`}
          tone="success"
          icon={<UserPlus className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Full-Width 12-Month Side-by-Side Comparison Chart */}
      <section className="card-surface p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-fg">
              {metricMeta[chartMetric].label} &mdash; {data.year} vs{" "}
              {data.compareYear} ({scopeLabel})
            </h2>
            <p className="text-[11.5px] text-fg-muted">
              Click any month bar to open its full page breakdown
            </p>
          </div>
          <div className="flex items-center gap-4 text-[11.5px] font-medium text-fg-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-primary" />
              {data.year}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-chart-secondary" />
              {data.compareYear}
            </span>
          </div>
        </div>

        <div className="h-[290px] w-full">
          {!hasChartData ? (
            <div className="flex h-full flex-col items-center justify-center rounded-xl border border-border bg-surface-2 text-center">
              <TrendingUp className="mb-2 h-5 w-5 text-primary" />
              <p className="text-xs font-semibold text-fg">
                No YoY data available for this metric yet
              </p>
              <p className="mt-0.5 text-[11px] text-fg-muted">
                Sync reel insights or select another year to compare.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                key={`${data.year}-${data.compareYear}-${pageId}-${chartMetric}`}
                data={chartData}
                margin={{ top: 10, right: 12, left: 4, bottom: 4 }}
                barGap={4}
                barCategoryGap="24%"
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--chart-grid)"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  interval={0}
                  tick={{ fontSize: 11.5, fill: "var(--text-muted)", fontWeight: 500 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 10.5, fill: "var(--text-faint)" }}
                  tickFormatter={(v) =>
                    metricMeta[chartMetric].isCount
                      ? formatNumber(Number(v))
                      : formatCompact(Number(v))
                  }
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <Tooltip
                  cursor={{ fill: "var(--primary-soft)" }}
                  formatter={(v, name) => [
                    formatNumber(Number(v)),
                    name === "primary" ? `${data.year}` : `${data.compareYear}`,
                  ]}
                  contentStyle={{
                    borderRadius: 10,
                    border: "1px solid var(--border-strong)",
                    backgroundColor: "var(--surface-3)",
                    color: "var(--text)",
                    boxShadow: "var(--glow-halo-sm)",
                    fontSize: 11.5,
                  }}
                  labelStyle={{ color: "var(--text)", fontWeight: 600 }}
                  itemStyle={{ color: "var(--text-muted)" }}
                />
                <Bar
                  dataKey="compare"
                  fill="var(--chart-secondary)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                  style={{ cursor: "pointer" }}
                  onClick={(entry) => {
                    const m = (entry as unknown as { month?: number })?.month;
                    if (m) onOpenMonth(data.compareYear, m);
                  }}
                />
                <Bar
                  dataKey="primary"
                  fill="var(--primary)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                  style={{ cursor: "pointer" }}
                  onClick={(entry) => {
                    const m = (entry as unknown as { month?: number })?.month;
                    if (m) onOpenMonth(data.year, m);
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* 4. Tabbed Archive Table: Month-by-Month (12) | Page-by-Page */}
      <section className="card-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-4 py-2.5">
          <div className="seg-group inline-flex text-xs">
            <button
              type="button"
              onClick={() => setTableTab("months")}
              className={`rounded-md px-3 py-1 font-semibold ${
                tableTab === "months" ? "seg-item-active" : "seg-item"
              }`}
            >
              Month-by-Month (12)
            </button>
            <button
              type="button"
              onClick={() => setTableTab("pages")}
              className={`rounded-md px-3 py-1 font-semibold ${
                tableTab === "pages" ? "seg-item-active" : "seg-item"
              }`}
            >
              Page-by-Page ({data.perPage.length})
            </button>
          </div>

          <span className="text-[11px] text-fg-muted">
            {tableTab === "months"
              ? `Click any month row to inspect ${scopeLabel} in Monthly Breakdown`
              : `Click any city page to filter the 12-month YoY chart above`}
          </span>
        </div>

        {tableTab === "months" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="whitespace-nowrap px-4 py-2.5">Month</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    {data.compareYear} Views
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    {data.year} Views
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    YoY Change
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    Views Gained (incl. older)
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    Reels
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    Followers Gain
                  </th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right">
                    Stories
                  </th>
                  <th className="whitespace-nowrap px-4 py-2.5 text-right">
                    SLA %
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {data.months.map((m) => (
                  <tr
                    key={m.month}
                    onClick={() => onOpenMonth(data.year, m.month)}
                    className="cursor-pointer transition-colors duration-150 hover:bg-surface-3"
                  >
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-fg">{m.label}</span>
                        {m.primary.status === "locked" ? (
                          <span className="inline-flex items-center gap-0.5 rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 text-[9.5px] font-semibold text-fg-muted">
                            <Lock className="h-2.5 w-2.5" />
                            Locked
                          </span>
                        ) : m.primary.status === "live" ? (
                          <span className="inline-flex items-center gap-0.5 rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 text-[9.5px] font-semibold text-primary-light">
                            <Radio className="h-2.5 w-2.5" />
                            Live
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-fg-muted">
                      {formatCompact(m.compare.reelViews)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-fg">
                      {formatCompact(m.primary.reelViews)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <YoyBadge pct={m.viewsYoyPct} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-semibold text-primary-light">
                        {formatCompact(m.primary.viewsGained)}
                      </div>
                      {m.primary.lateViewsFromOlderReels !== null &&
                        m.primary.lateViewsFromOlderReels > 0 && (
                          <div className="text-[10px] text-fg-subtle">
                            +{formatCompact(m.primary.lateViewsFromOlderReels)}{" "}
                            older
                          </div>
                        )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-semibold text-fg">
                        {formatNumber(m.primary.reelsPublished)}
                      </div>
                      <div className="text-[10px] text-fg-subtle">
                        vs {formatNumber(m.compare.reelsPublished)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-semibold text-success">
                        {m.primary.followersGained !== null
                          ? `${m.primary.followersGained >= 0 ? "+" : ""}${formatCompact(m.primary.followersGained)}`
                          : "—"}
                      </div>
                      <div className="text-[10px] text-fg-subtle">
                        vs{" "}
                        {m.compare.followersGained !== null
                          ? `+${formatCompact(m.compare.followersGained)}`
                          : "—"}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="font-medium text-fg">
                        {formatNumber(m.primary.storiesPublished)}
                      </div>
                      <div className="text-[10px] text-fg-subtle">
                        vs {formatNumber(m.compare.storiesPublished)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-fg">
                      {formatPct(m.primary.completionPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="glow-edge-t border-t border-border-strong bg-surface-2 font-semibold text-fg">
                <tr>
                  <td className="px-4 py-2.5">Full Year Total</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-fg-muted">
                    {formatCompact(data.totals.compare.reelViews)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatCompact(data.totals.primary.reelViews)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <YoyBadge pct={data.totals.viewsYoyPct} />
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-primary-light">
                    {formatCompact(data.totals.primary.viewsGained)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(data.totals.primary.reelsPublished)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-success">
                    {data.totals.primary.followersGained !== null
                      ? `+${formatCompact(data.totals.primary.followersGained)}`
                      : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(data.totals.primary.storiesPublished)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {formatPct(data.totals.primary.completionPct)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="whitespace-nowrap px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => togglePageSort("cityName")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Instagram Page
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  {(
                    [
                      {
                        key: "compareViews",
                        label: `${data.compareYear} Views`,
                      },
                      { key: "primaryViews", label: `${data.year} Views` },
                      { key: "viewsYoyPct", label: "YoY Change" },
                      { key: "viewsGained", label: "Views Gained" },
                      { key: "reels", label: "Reels" },
                      { key: "followers", label: "Followers Gain" },
                      { key: "sla", label: "Avg SLA %" },
                    ] as const
                  ).map((col) => (
                    <th
                      key={col.key}
                      className={`${col.key === "sla" ? "px-4" : "px-3"} whitespace-nowrap py-2.5 text-right`}
                    >
                      <button
                        type="button"
                        onClick={() => togglePageSort(col.key)}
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
                {sortedPerPage.map((p) => {
                  const isSelected = pageId === p.pageId;
                  return (
                    <tr
                      key={p.pageId}
                      onClick={() => setPageId(isSelected ? "" : p.pageId)}
                      className={`cursor-pointer transition-colors duration-150 ${
                        isSelected ? "bg-primary-soft" : "hover:bg-surface-3"
                      }`}
                    >
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <div className="font-semibold text-fg">{p.cityName}</div>
                        <div className="text-[10.5px] text-fg-subtle">
                          {p.username ? `@${p.username}` : p.ownerLabel}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-fg-muted">
                        {formatCompact(p.compare.reelViews)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-fg">
                        {formatCompact(p.primary.reelViews)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <YoyBadge pct={p.viewsYoyPct} />
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-primary-light">
                        {formatCompact(p.primary.viewsGained)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <div className="font-semibold text-fg">
                          {formatNumber(p.primary.reelsPublished)}
                        </div>
                        <div className="text-[10px] text-fg-subtle">
                          vs {formatNumber(p.compare.reelsPublished)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <div className="font-semibold text-success">
                          {p.primary.followersGained !== null
                            ? `+${formatCompact(p.primary.followersGained)}`
                            : "—"}
                        </div>
                        <div className="text-[10px] text-fg-subtle">
                          vs{" "}
                          {p.compare.followersGained !== null
                            ? `+${formatCompact(p.compare.followersGained)}`
                            : "—"}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-fg">
                        {formatPct(p.primary.completionPct)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
