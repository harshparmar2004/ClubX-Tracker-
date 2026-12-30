"use client";

import {
  ArrowLeftRight,
  ArrowUpDown,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  ExternalLink,
  Film,
  Filter,
  Flame,
  GitCompareArrows,
  Layers,
  Plus,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip, PageStatusChip } from "@/components/ui/StatusChip";
import {
  fetchJsonCached,
  getCachedJson,
} from "@/lib/cache/client-cache";
import type { DailyStatus, PageStatus } from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatNumber,
  formatPct,
} from "@/lib/format";
import { formatPostsCarouselsSummary } from "@/lib/metrics/media";
import { addDaysToDateKey } from "@/lib/metrics/timezone";

type CompareBasis = "day" | "month";
type CompareEntity = "page" | "person";
type TrendMetric = "workPct" | "reels" | "stories";
type BarMetric = "target" | "volume";
type PerfFilter = "all" | "strong" | "below80" | "missed";

type SortKey =
  | "overall"
  | "compositeScore"
  | "compliancePct"
  | "avgDailyWorkPct"
  | "storiesCount"
  | "reelsCount"
  | "daysMissed"
  | "totalViews"
  | "cityName";

interface CompareDailyPoint {
  date: string;
  label: string;
  stories: number;
  reels: number;
  posts: number;
  workPct: number;
  status: DailyStatus | null;
  views: number;
}

interface CompareRow {
  pageId: string;
  cityName: string;
  ownerLabel: string;
  username: string | null;
  status: PageStatus;
  isConnected: boolean;
  lastSyncAt: string | null;
  pagesCount?: number;
  storyMin: number;
  reelMin: number;
  postMin: number;
  compositeScore: number;
  compliancePct: number | null;
  avgDailyWorkPct: number | null;
  currentStreak: number;
  daysComplete: number;
  daysPartial: number;
  daysMissed: number;
  daysIncomplete: number;
  countableDays: number;
  storiesCount: number;
  storiesTarget: number;
  storiesPct: number;
  avgStoriesPerDay: number | null;
  reelsCount: number;
  reelsTarget: number;
  reelsPct: number;
  avgReelsPerDay: number | null;
  carouselsCount: number;
  singlePostsCount: number;
  postsCount: number;
  totalViews: number | null;
  avgViewsPerReel: number | null;
  totalLikes: number | null;
  engagementRatePct: number | null;
  followersEnd: number | null;
  followersGained: number | null;
  today: {
    stories: number;
    reels: number;
    posts: number;
    status: DailyStatus;
    workPct: number;
  };
  topReel: {
    id: string;
    permalink: string | null;
    caption: string | null;
    views: number | null;
    likes: number | null;
    posted_at: string;
    content_kind: "reel" | "carousel" | "post";
  } | null;
  dailySeries: CompareDailyPoint[];
  ranks: {
    overall: number;
    compliance: number | null;
    workPct: number | null;
    stories: number | null;
    reels: number | null;
    views: number | null;
    avgViews: number | null;
    followers: number | null;
    engagement: number | null;
  };
}

interface CompareApiResponse {
  range: string;
  rangeLabel: string;
  selectedDateKey: string;
  startDateKey: string;
  endDateKey: string;
  todayKey: string;
  timezone: string;
  year: number;
  month: number;
  availableYears: number[];
  chartDateKeys: string[];
  defaultStoryMin: number;
  defaultReelMin: number;
  fleetBenchmarks: {
    totalPages: number;
    totalHandlers: number;
    avgCompositeScore: number;
    avgCompliancePct: number | null;
    avgDailyWorkPct: number | null;
    avgStories: number;
    avgReels: number;
    avgPosts: number;
    avgMissedDays: number;
    avgViews: number | null;
    avgViewsPerReel: number | null;
    avgFollowersGained: number | null;
    avgLikes: number | null;
    avgEngagementRatePct: number | null;
    totalStories: number;
    totalReels: number;
    totalPosts: number;
    totalViews: number | null;
  };
  rows: CompareRow[];
  handlerRows: CompareRow[];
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

const SERIES_COLORS = [
  "var(--primary)",
  "var(--info)",
  "var(--success)",
  "var(--warning)",
];

const SERIES_DOT_CLASSES = [
  "bg-primary",
  "bg-info",
  "bg-success",
  "bg-warning",
];

const SERIES_BORDER_CLASSES = [
  "border-t-primary",
  "border-t-info",
  "border-t-success",
  "border-t-warning",
];

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "overall", label: "Overall Rank" },
  { value: "compositeScore", label: "Performance Score" },
  { value: "compliancePct", label: "Compliance %" },
  { value: "avgDailyWorkPct", label: "Daily Work %" },
  { value: "reelsCount", label: "Reels Published" },
  { value: "storiesCount", label: "Stories Shared" },
  { value: "totalViews", label: "Total Views" },
  { value: "daysMissed", label: "Fewest Missed Days" },
  { value: "cityName", label: "Name (A–Z)" },
];

const STATUS_OPTIONS: Array<{ value: PerfFilter; label: string }> = [
  { value: "all", label: "All Performance Levels" },
  { value: "strong", label: "Strong (≥80% Compliance)" },
  { value: "below80", label: "Needs Focus (<80%)" },
  { value: "missed", label: "Has Missed Days" },
];

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-6 min-w-[30px] items-center justify-center gap-0.5 rounded-md border border-warning-border bg-warning-soft px-1.5 text-[11px] font-bold tabular-nums text-warning glow-chip-warning">
        <Crown className="h-3 w-3" />
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md border border-primary-border bg-primary-soft px-1.5 text-[11px] font-bold tabular-nums text-primary-light">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md border border-success-border bg-success-soft px-1.5 text-[11px] font-bold tabular-nums text-success">
        #3
      </span>
    );
  }
  return (
    <span className="inline-flex h-6 min-w-[28px] items-center justify-center rounded-md border border-border bg-surface-2 px-1.5 text-[11px] font-semibold tabular-nums text-fg-muted">
      #{rank}
    </span>
  );
}

function formatDiff(
  diff: number | null,
  unit: "pct" | "num" | "compact" = "num"
): string {
  if (diff === null || !Number.isFinite(diff)) return "—";
  if (diff === 0) return "Even";
  const sign = diff > 0 ? "+" : "-";
  const abs = Math.abs(diff);
  if (unit === "pct") return `${sign}${Math.round(abs * 10) / 10}%`;
  if (unit === "compact") return `${sign}${formatCompact(abs)}`;
  return `${sign}${formatNumber(Math.round(abs))}`;
}

export default function ComparePagesPage() {
  const now = useMemo(() => new Date(), []);
  const [entityMode, setEntityMode] = useState<CompareEntity>("page");
  const [basis, setBasis] = useState<CompareBasis>("month");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);

  const initialUrl = `/api/compare?range=month&year=${now.getFullYear()}&month=${now.getMonth() + 1}`;
  const [data, setData] = useState<CompareApiResponse | null>(() =>
    getCachedJson<CompareApiResponse>(initialUrl)
  );
  const [loading, setLoading] = useState<boolean>(!data);

  // Clean unified filter popover state
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterIds, setFilterIds] = useState<string[]>([]);
  const [perfFilter, setPerfFilter] = useState<PerfFilter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("overall");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  // Chart toggles
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("workPct");
  const [barMetric, setBarMetric] = useState<BarMetric>("target");

  // Pinned IDs for Side-by-Side Comparison & Trend Chart (up to 4)
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const filterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ range: basis });
    if (basis === "month") {
      qs.set("year", String(year));
      qs.set("month", String(month));
    } else if (selectedDate) {
      qs.set("date", selectedDate);
    }
    const url = `/api/compare?${qs.toString()}`;
    const cached = getCachedJson<CompareApiResponse>(url);
    if (cached) {
      setData(cached);
      setLoading(false);
      if (!selectedDate && cached.todayKey) setSelectedDate(cached.todayKey);
    } else {
      setLoading(true);
    }
    try {
      const fresh = await fetchJsonCached<CompareApiResponse>(url, {
        staleMs: 25_000,
      });
      setData(fresh);
      if (!selectedDate && fresh.todayKey) setSelectedDate(fresh.todayKey);
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    } finally {
      setLoading(false);
    }
  }, [basis, year, month, selectedDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeDataset = useMemo(() => {
    if (!data) return [];
    return entityMode === "person" ? data.handlerRows : data.rows;
  }, [data, entityMode]);

  useEffect(() => {
    setFilterIds([]);
    if (activeDataset.length === 0) {
      setCompareIds([]);
      return;
    }
    setCompareIds(
      activeDataset.slice(0, Math.min(2, activeDataset.length)).map((r) => r.pageId)
    );
  }, [entityMode, activeDataset.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeDataset.length === 0) return;
    setCompareIds((prev) => {
      const validIds = new Set(activeDataset.map((r) => r.pageId));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return activeDataset
        .slice(0, Math.min(2, activeDataset.length))
        .map((r) => r.pageId);
    });
  }, [activeDataset]);

  const shiftMonth = (delta: number) => {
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
  };

  const shiftDay = (delta: number) => {
    const base = selectedDate || data?.todayKey;
    if (!base) return;
    const next = addDaysToDateKey(base, delta);
    if (data?.todayKey && next > data.todayKey) return;
    setSelectedDate(next);
  };

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(
        key === "overall" || key === "cityName" || key === "daysMissed"
          ? "asc"
          : "desc"
      );
    }
  };

  const filteredRows = useMemo(() => {
    const filtered = activeDataset.filter((r) => {
      if (filterIds.length > 0 && !filterIds.includes(r.pageId)) return false;
      if (perfFilter === "strong" && (r.compliancePct ?? -1) < 80) return false;
      if (
        perfFilter === "below80" &&
        (r.compliancePct === null || r.compliancePct >= 80)
      ) {
        return false;
      }
      if (perfFilter === "missed" && r.daysMissed === 0) return false;
      return true;
    });

    const dir = sortDir === "desc" ? -1 : 1;
    return [...filtered].sort((a, b) => {
      if (sortBy === "cityName") {
        return a.cityName.localeCompare(b.cityName) * dir;
      }
      if (sortBy === "overall") {
        return (a.ranks.overall - b.ranks.overall) * dir;
      }
      const getVal = (row: CompareRow): number | null => {
        switch (sortBy) {
          case "compositeScore":
            return row.compositeScore;
          case "compliancePct":
            return row.compliancePct;
          case "avgDailyWorkPct":
            return row.avgDailyWorkPct;
          case "storiesCount":
            return row.storiesCount;
          case "reelsCount":
            return row.reelsCount;
          case "daysMissed":
            return row.daysMissed;
          case "totalViews":
            return row.totalViews;
          default:
            return row.ranks.overall;
        }
      };
      const va = getVal(a);
      const vb = getVal(b);
      if (va === null && vb === null) return a.cityName.localeCompare(b.cityName);
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va !== vb) return (va - vb) * dir;
      return a.ranks.overall - b.ranks.overall;
    });
  }, [activeDataset, filterIds, perfFilter, sortBy, sortDir]);

  const rowById = useMemo(() => {
    const map = new Map<string, CompareRow>();
    for (const r of activeDataset) map.set(r.pageId, r);
    return map;
  }, [activeDataset]);

  const comparedItems = useMemo(
    () =>
      compareIds
        .map((id) => rowById.get(id))
        .filter((r): r is CompareRow => Boolean(r)),
    [compareIds, rowById]
  );

  const togglePin = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= 4) return [...prev.slice(0, 3), id];
      return [...prev, id];
    });
  };

  const replaceSlot = (slotIdx: number, newId: string) => {
    setCompareIds((prev) => {
      const next = [...prev];
      const existingIdx = next.indexOf(newId);
      if (existingIdx !== -1 && existingIdx !== slotIdx) {
        const tmp = next[slotIdx];
        next[slotIdx] = newId;
        if (tmp) next[existingIdx] = tmp;
        return next;
      }
      next[slotIdx] = newId;
      return next;
    });
  };

  const addSlot = () => {
    if (compareIds.length >= 4) return;
    const nextItem = activeDataset.find((r) => !compareIds.includes(r.pageId));
    if (nextItem) setCompareIds((prev) => [...prev, nextItem.pageId]);
  };

  const removeSlot = (slotIdx: number) => {
    setCompareIds((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== slotIdx)
    );
  };

  const swapFirstTwo = () => {
    setCompareIds((prev) =>
      prev.length < 2 ? prev : [prev[1], prev[0], ...prev.slice(2)]
    );
  };

  // Focused 7-row core comparison metrics (easy to read, zero clutter)
  const coreMetrics = useMemo(() => {
    if (!data) return [];
    const fb = data.fleetBenchmarks;
    return [
      {
        key: "score",
        label: "Performance Score",
        hint: "Overall 0–100 rating",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.compositeScore,
        format: (r: CompareRow) => `${r.compositeScore} / 100`,
        benchVal: fb.avgCompositeScore,
        benchLabel: `${fb.avgCompositeScore} / 100`,
      },
      {
        key: "compliance",
        label: "Target Compliance",
        hint: "Days hitting full target",
        lowerIsBetter: false,
        unit: "pct" as const,
        getVal: (r: CompareRow) => r.compliancePct,
        format: (r: CompareRow) =>
          `${formatPct(r.compliancePct)} · ${r.daysComplete}/${r.countableDays}d`,
        benchVal: fb.avgCompliancePct,
        benchLabel: formatPct(fb.avgCompliancePct),
      },
      {
        key: "work",
        label: basis === "day" ? "Daily Task Progress" : "Avg Daily Task Progress",
        hint: "Stories + Reels completion",
        lowerIsBetter: false,
        unit: "pct" as const,
        getVal: (r: CompareRow) => r.avgDailyWorkPct,
        format: (r: CompareRow) => formatPct(r.avgDailyWorkPct),
        benchVal: fb.avgDailyWorkPct,
        benchLabel: formatPct(fb.avgDailyWorkPct),
      },
      {
        key: "stories",
        label: "Stories Shared",
        hint: "Posted vs target",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.storiesCount,
        format: (r: CompareRow) =>
          `${formatNumber(r.storiesCount)} / ${formatNumber(r.storiesTarget)} (${r.storiesPct}%)`,
        benchVal: fb.avgStories,
        benchLabel: `${formatNumber(fb.avgStories)} avg`,
      },
      {
        key: "reels",
        label: "Reels Published",
        hint: "Posted vs target",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.reelsCount,
        format: (r: CompareRow) =>
          `${formatNumber(r.reelsCount)} / ${formatNumber(r.reelsTarget)} (${r.reelsPct}%)`,
        benchVal: fb.avgReels,
        benchLabel: `${formatNumber(fb.avgReels)} avg`,
      },
      {
        key: "missed",
        label: "Missed Days",
        hint: "0-post days (fewer is better)",
        lowerIsBetter: true,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.daysMissed,
        format: (r: CompareRow) =>
          `${r.daysMissed} ${r.daysMissed === 1 ? "day" : "days"}`,
        benchVal: fb.avgMissedDays,
        benchLabel: `${fb.avgMissedDays} avg`,
      },
      {
        key: "views",
        label: "Total Views & Growth",
        hint: "Views · Avg/Reel · Followers",
        lowerIsBetter: false,
        unit: "compact" as const,
        getVal: (r: CompareRow) => r.totalViews,
        format: (r: CompareRow) =>
          r.totalViews !== null
            ? `${formatCompact(r.totalViews)}${r.avgViewsPerReel !== null ? ` (${formatCompact(r.avgViewsPerReel)}/reel)` : ""}`
            : r.followersGained !== null
              ? `${r.followersGained >= 0 ? "+" : ""}${formatNumber(r.followersGained)} followers`
              : "Awaiting insights",
        benchVal: fb.avgViews,
        benchLabel: fb.avgViews !== null ? formatCompact(fb.avgViews) : "—",
      },
    ];
  }, [data, basis]);

  const winsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of comparedItems) map.set(p.pageId, 0);
    if (comparedItems.length < 2) return map;
    for (const m of coreMetrics) {
      const vals = comparedItems
        .map((p) => ({ id: p.pageId, v: m.getVal(p) }))
        .filter((x): x is { id: string; v: number } => x.v !== null);
      if (vals.length < 2) continue;
      const best = m.lowerIsBetter
        ? Math.min(...vals.map((x) => x.v))
        : Math.max(...vals.map((x) => x.v));
      if (vals.every((x) => x.v === best)) continue;
      for (const x of vals) {
        if (x.v === best) map.set(x.id, (map.get(x.id) ?? 0) + 1);
      }
    }
    return map;
  }, [comparedItems, coreMetrics]);

  // Visual Trends Data
  const trendData = useMemo(() => {
    if (!data || comparedItems.length === 0) return [];
    return data.chartDateKeys.map((dk, idx) => {
      const pt: Record<string, string | number> = {
        date: dk,
        label: dk.slice(5),
      };
      for (const p of comparedItems) {
        const d = p.dailySeries[idx];
        pt[p.pageId] =
          trendMetric === "workPct"
            ? (d?.workPct ?? 0)
            : trendMetric === "reels"
              ? (d?.reels ?? 0)
              : (d?.stories ?? 0);
      }
      return pt;
    });
  }, [data, comparedItems, trendMetric]);

  const barData = useMemo(() => {
    const src = filteredRows.length > 0 ? filteredRows : comparedItems;
    return src.slice(0, 8).map((r) => ({
      name: r.cityName.length > 16 ? `${r.cityName.slice(0, 15)}…` : r.cityName,
      "Stories %": Math.min(100, r.storiesPct),
      "Reels %": Math.min(100, r.reelsPct),
      "Work %": r.avgDailyWorkPct ?? r.today.workPct,
      Stories: r.storiesCount,
      Reels: r.reelsCount,
      Posts: r.postsCount,
    }));
  }, [filteredRows, comparedItems]);

  const handleExportCsv = () => {
    if (!data) return;
    const isPerson = entityMode === "person";
    const headers = [
      "Rank",
      isPerson ? "Person" : "Page",
      isPerson ? "Pages Managed" : "Handler",
      "Score",
      "Compliance %",
      "Work %",
      "Stories",
      "Stories Target",
      "Reels",
      "Reels Target",
      "Posts",
      "Missed Days",
      "Views",
      "Avg Views / Reel",
      "Followers Δ",
    ];
    const lines = filteredRows.map((r) => [
      r.ranks.overall,
      r.cityName,
      r.ownerLabel,
      r.compositeScore,
      r.compliancePct ?? "",
      r.avgDailyWorkPct ?? "",
      r.storiesCount,
      r.storiesTarget,
      r.reelsCount,
      r.reelsTarget,
      r.postsCount,
      r.daysMissed,
      r.totalViews ?? "",
      r.avgViewsPerReel ?? "",
      r.followersGained ?? "",
    ]);
    const csv = [headers, ...lines]
      .map((row) =>
        row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")
      )
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clubx-compare-${entityMode}-${data.startDateKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const isPersonMode = entityMode === "person";
  const entityNoun = isPersonMode ? "Person" : "Page";
  const entityPlural = isPersonMode ? "People" : "Pages";
  const activeFilterCount = filterIds.length + (perfFilter !== "all" ? 1 : 0);
  const activeDateVal = selectedDate || data.selectedDateKey || data.todayKey;

  const years = Array.from(
    new Set([
      ...(data.availableYears ?? []),
      now.getFullYear() - 1,
      now.getFullYear(),
      now.getFullYear() + 1,
    ])
  ).sort((a, b) => b - a);

  return (
    <div className="space-y-5">
      {/* 1. Clean 64px Top Header */}
      <PageHeaderBar
        title="Compare Performance"
        badges={
          <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-fg-muted">
            {data.rangeLabel}
          </span>
        }
        subtitle={`Simple ${isPersonMode ? "person-by-person" : "page-by-page"} comparison · Visual trends & complete execution ranking`}
        actions={
          <button
            type="button"
            onClick={handleExportCsv}
            className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        }
      />

      {/* 2. SIMPLIFIED SINGLE-ROW TOP BAR (Only 3 Clean Control Zones!) */}
      <div className="card-panel z-20 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* LEFT: By Page vs By Person */}
          <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
            <button
              type="button"
              onClick={() => setEntityMode("page")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-semibold whitespace-nowrap transition-all ${
                entityMode === "page" ? "seg-item-active" : "seg-item"
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              By Page
            </button>
            <button
              type="button"
              onClick={() => setEntityMode("person")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-semibold whitespace-nowrap transition-all ${
                entityMode === "person" ? "seg-item-active" : "seg-item"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              By Person
            </button>
          </div>

          {/* CENTER: Daily vs Monthly + Compact Stepper */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
              <button
                type="button"
                onClick={() => setBasis("day")}
                className={`inline-flex h-7 items-center rounded-md px-3 font-semibold transition-all ${
                  basis === "day" ? "seg-item-active" : "seg-item"
                }`}
              >
                Daily
              </button>
              <button
                type="button"
                onClick={() => setBasis("month")}
                className={`inline-flex h-7 items-center rounded-md px-3 font-semibold transition-all ${
                  basis === "month" ? "seg-item-active" : "seg-item"
                }`}
              >
                Monthly
              </button>
            </div>

            {basis === "day" ? (
              <div className="inline-flex h-9 items-center gap-0.5 rounded-lg border border-border-strong bg-surface-2 px-1 text-xs">
                <button
                  type="button"
                  onClick={() => shiftDay(-1)}
                  aria-label="Previous day"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <input
                  type="date"
                  max={data.todayKey}
                  value={activeDateVal}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  aria-label="Select date"
                  className="cursor-pointer rounded-md bg-transparent px-1.5 py-1 text-xs font-semibold tabular-nums text-fg focus:outline-none"
                />
                <button
                  type="button"
                  disabled={activeDateVal >= data.todayKey}
                  onClick={() => shiftDay(1)}
                  aria-label="Next day"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                {activeDateVal !== data.todayKey && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(data.todayKey)}
                    className="ml-0.5 rounded-md bg-primary-soft px-2 py-1 text-[11px] font-semibold text-primary-light hover:bg-surface-3"
                  >
                    Today
                  </button>
                )}
              </div>
            ) : (
              <div className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  aria-label="Previous month"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <div className="flex items-center gap-0.5 px-1">
                  <select
                    value={month}
                    aria-label="Month"
                    onChange={(e) => setMonth(Number(e.target.value))}
                    className="cursor-pointer rounded-md bg-transparent px-1.5 py-1 text-xs font-semibold text-fg hover:bg-surface-3 focus:outline-none"
                  >
                    {MONTHS.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true" className="h-3.5 w-px bg-border" />
                  <select
                    value={year}
                    aria-label="Year"
                    onChange={(e) => setYear(Number(e.target.value))}
                    className="cursor-pointer rounded-md bg-transparent px-1.5 py-1 text-xs font-semibold tabular-nums text-fg hover:bg-surface-3 focus:outline-none"
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  aria-label="Next month"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* RIGHT: Single Unified Filter Popover + Sort Select */}
          <div className="flex items-center gap-2">
            <div className="relative" ref={filterRef}>
              <button
                type="button"
                onClick={() => setFilterOpen((o) => !o)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all ${
                  activeFilterCount > 0
                    ? "chip-filter-active"
                    : "btn-secondary-dark text-fg"
                }`}
              >
                <Filter className="h-3.5 w-3.5" />
                <span>
                  {activeFilterCount > 0
                    ? `Filters (${activeFilterCount})`
                    : "Filter"}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 opacity-60 transition-transform ${
                    filterOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {filterOpen && (
                <div className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl">
                  {/* Status Filter */}
                  <div className="border-b border-border p-3">
                    <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                      Performance Status
                    </div>
                    <div className="flex flex-col gap-1">
                      {STATUS_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setPerfFilter(opt.value)}
                          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                            perfFilter === opt.value
                              ? "bg-primary-soft font-semibold text-fg"
                              : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                          }`}
                        >
                          <span>{opt.label}</span>
                          {perfFilter === opt.value && (
                            <Check className="h-3.5 w-3.5 text-primary-light" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Pages / People Vertical Checklist */}
                  <div className="p-3">
                    <div className="mb-2 flex items-center justify-between text-[10.5px]">
                      <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                        Select {entityPlural} ({activeDataset.length})
                      </span>
                      {(filterIds.length > 0 || perfFilter !== "all") && (
                        <button
                          type="button"
                          onClick={() => {
                            setFilterIds([]);
                            setPerfFilter("all");
                          }}
                          className="font-semibold text-primary-light hover:underline"
                        >
                          Reset all
                        </button>
                      )}
                    </div>
                    <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
                      {activeDataset.map((r) => {
                        const checked = filterIds.includes(r.pageId);
                        return (
                          <label
                            key={r.pageId}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                              checked
                                ? "bg-primary-soft text-fg"
                                : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setFilterIds((prev) =>
                                    prev.includes(r.pageId)
                                      ? prev.filter((id) => id !== r.pageId)
                                      : [...prev, r.pageId]
                                  )
                                }
                                className="h-3.5 w-3.5 shrink-0 rounded border-border-strong accent-primary"
                              />
                              <span className="truncate font-medium text-fg">
                                #{r.ranks.overall} {r.cityName}
                              </span>
                            </span>
                            <span className="shrink-0 text-[11px] font-bold tabular-nums text-primary-light">
                              {r.compositeScore}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <select
              value={sortBy}
              onChange={(e) => {
                const k = e.target.value as SortKey;
                setSortBy(k);
                setSortDir(
                  k === "overall" || k === "cityName" || k === "daysMissed"
                    ? "asc"
                    : "desc"
                );
              }}
              aria-label="Sort ranking"
              className="input-dark h-9 rounded-lg px-2.5 text-xs font-semibold"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Sort: {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {activeDataset.length === 0 ? (
        <EmptyState
          title="No Instagram pages connected yet"
          description="Connect your city pages in Settings → Accounts to compare rankings, trends, and daily or monthly performance."
        />
      ) : (
        <>
          {/* 3. SECTION 1: SIDE-BY-SIDE COMPARISON (Clean Cards + 7 Clear Comparison Bars) */}
          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-primary-light">
                  <GitCompareArrows className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold text-fg">
                    Side-by-Side {entityNoun} Comparison
                  </h2>
                  <p className="text-[11.5px] text-fg-muted">
                    Direct comparison across key metrics · Winning numbers highlight in green
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {comparedItems.length >= 2 && (
                  <button
                    type="button"
                    onClick={swapFirstTwo}
                    className="btn-secondary-dark inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Swap
                  </button>
                )}
                {compareIds.length < Math.min(4, activeDataset.length) && (
                  <button
                    type="button"
                    onClick={addSlot}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-primary-border bg-primary-soft px-2.5 text-xs font-semibold text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add {entityNoun}
                  </button>
                )}
              </div>
            </div>

            {/* Clean Top Comparison Identity Cards */}
            <div className="grid grid-cols-1 gap-3.5 border-b border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
              {comparedItems.map((p, idx) => {
                const wins = winsMap.get(p.pageId) ?? 0;
                return (
                  <div
                    key={p.pageId}
                    className={`glow-border glow-2 rounded-xl border border-border border-t-2 bg-surface-2 p-3.5 ${SERIES_BORDER_CLASSES[idx % SERIES_BORDER_CLASSES.length]}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-fg-subtle">
                        <span
                          className={`h-2 w-2 rounded-full ${SERIES_DOT_CLASSES[idx % SERIES_DOT_CLASSES.length]}`}
                        />
                        {entityNoun} {idx + 1}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <RankBadge rank={p.ranks.overall} />
                        {comparedItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeSlot(idx)}
                            aria-label={`Remove ${p.cityName}`}
                            className="rounded p-0.5 text-fg-subtle hover:bg-surface-3 hover:text-fg"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <select
                      value={p.pageId}
                      onChange={(e) => replaceSlot(idx, e.target.value)}
                      aria-label={`Select ${entityNoun} ${idx + 1}`}
                      className="input-dark mt-2.5 w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold text-fg"
                    >
                      {activeDataset.map((opt) => (
                        <option key={opt.pageId} value={opt.pageId}>
                          #{opt.ranks.overall} {opt.cityName}
                        </option>
                      ))}
                    </select>

                    <div className="mt-2 truncate text-[11px] text-fg-muted">
                      {!isPersonMode && p.username ? `@${p.username} · ` : ""}
                      {p.ownerLabel}
                    </div>

                    {/* Clean 3-stat mini summary */}
                    <div className="mt-3 grid grid-cols-3 gap-1.5 border-t border-border pt-2.5 text-center">
                      <div className="rounded-lg bg-surface px-1.5 py-1.5">
                        <div className="text-[10px] text-fg-subtle">Score</div>
                        <div className="mt-0.5 text-xs font-bold tabular-nums text-primary-light">
                          {p.compositeScore}
                        </div>
                      </div>
                      <div className="rounded-lg bg-surface px-1.5 py-1.5">
                        <div className="text-[10px] text-fg-subtle">Stories</div>
                        <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                          {p.storiesCount}
                        </div>
                      </div>
                      <div className="rounded-lg bg-surface px-1.5 py-1.5">
                        <div className="text-[10px] text-fg-subtle">Reels</div>
                        <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                          {p.reelsCount}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[11px]">
                      {comparedItems.length >= 2 ? (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            wins > 0 ? "text-success" : "text-fg-muted"
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          Leads {wins}/7 metrics
                        </span>
                      ) : (
                        <DailyStatusChip status={p.today.status} compact />
                      )}
                      {!isPersonMode && (
                        <Link
                          href={`/pages/${p.pageId}`}
                          className="font-semibold text-primary-light hover:underline"
                        >
                          Full Report →
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Clean Benchmark / Multi-page readiness card when only 1 exists */}
              {activeDataset.length === 1 && (
                <div className="flex flex-col justify-between rounded-xl border border-dashed border-border-strong bg-surface-2/60 p-4 sm:col-span-1 lg:col-span-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <Users className="h-4 w-4 text-primary-light" />
                      Comparing Against Daily Target ({data.defaultStoryMin} Stories + {data.defaultReelMin} Reels)
                    </div>
                    <p className="max-w-2xl text-xs leading-relaxed text-fg-muted">
                      Right now <strong className="text-fg">{activeDataset[0].cityName}</strong> is your only connected account. As soon as you add your remaining city pages in{" "}
                      <Link
                        href="/settings"
                        className="font-semibold text-primary-light hover:underline"
                      >
                        Settings → Accounts
                      </Link>
                      , you can pick any 2 to 4 pages or team members side-by-side here with automatic green winner highlights and live differences.
                    </p>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Link
                      href="/settings"
                      className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Connect More City Pages
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Clean 7-Row Core Comparison Matrix */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="w-[210px] px-5 py-2.5">Metric</th>
                    {comparedItems.map((p, idx) => (
                      <th key={p.pageId} className="min-w-[180px] px-4 py-2.5">
                        <div className="flex items-center gap-1.5 text-fg">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${SERIES_DOT_CLASSES[idx % SERIES_DOT_CLASSES.length]}`}
                          />
                          <span className="truncate">{p.cityName}</span>
                        </div>
                      </th>
                    ))}
                    <th className="min-w-[125px] border-l border-border px-4 py-2.5 text-right text-fg-muted">
                      {comparedItems.length === 2 ? "Difference" : "Fleet Avg"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {coreMetrics.map((m) => {
                    const rawVals = comparedItems.map((p) => m.getVal(p));
                    const validVals = rawVals.filter(
                      (v): v is number => v !== null
                    );
                    const best =
                      validVals.length >= 2
                        ? m.lowerIsBetter
                          ? Math.min(...validVals)
                          : Math.max(...validVals)
                        : null;
                    const tied =
                      best !== null && validVals.every((v) => v === best);
                    const maxBar = Math.max(
                      1,
                      ...validVals.map((v) => Math.abs(v)),
                      m.benchVal !== null ? Math.abs(m.benchVal) : 0
                    );

                    const diffVal =
                      comparedItems.length === 2 &&
                      rawVals[0] !== null &&
                      rawVals[1] !== null
                        ? rawVals[0] - rawVals[1]
                        : null;
                    const diffGood =
                      diffVal !== null &&
                      diffVal !== 0 &&
                      (m.lowerIsBetter ? diffVal < 0 : diffVal > 0);
                    const diffBad =
                      diffVal !== null &&
                      diffVal !== 0 &&
                      (m.lowerIsBetter ? diffVal > 0 : diffVal < 0);

                    return (
                      <tr
                        key={m.key}
                        className="transition-colors duration-150 hover:bg-surface-3"
                      >
                        <td className="px-5 py-3">
                          <div className="font-semibold text-fg">{m.label}</div>
                          <div className="text-[10.5px] text-fg-subtle">
                            {m.hint}
                          </div>
                        </td>
                        {comparedItems.map((p, idx) => {
                          const v = rawVals[idx];
                          const isWinner = !tied && best !== null && v === best;
                          const pct =
                            v !== null && v > 0
                              ? Math.min(100, Math.max(5, Math.round((v / maxBar) * 100)))
                              : 0;
                          return (
                            <td
                              key={p.pageId}
                              className={`px-4 py-3 align-middle ${
                                isWinner ? "bg-success-soft/35" : ""
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`font-semibold tabular-nums ${
                                    isWinner ? "text-success" : "text-fg"
                                  }`}
                                >
                                  {m.format(p)}
                                </span>
                                {isWinner && (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                                )}
                              </div>
                              {v !== null && (
                                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                                  <div
                                    className="h-full rounded-full transition-all duration-300"
                                    style={{
                                      width: `${pct}%`,
                                      backgroundColor: isWinner
                                        ? "var(--success)"
                                        : SERIES_COLORS[idx % SERIES_COLORS.length],
                                    }}
                                  />
                                </div>
                              )}
                            </td>
                          );
                        })}
                        <td className="border-l border-border px-4 py-3 text-right tabular-nums">
                          {comparedItems.length === 2 ? (
                            <span
                              className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                diffGood
                                  ? "bg-success-soft text-success"
                                  : diffBad
                                    ? "bg-danger-soft text-danger"
                                    : "text-fg-subtle"
                              }`}
                            >
                              {formatDiff(diffVal, m.unit)}
                            </span>
                          ) : (
                            <span className="font-medium text-fg-muted">
                              {m.benchLabel}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 4. SECTION 2: VISUAL TRENDS (Clean 2-Column Charts) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Left: Day-by-Day Visual Trend */}
            <div className="card-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[14px] font-semibold text-fg">
                    Performance Trend
                  </h3>
                  <p className="text-[11.5px] text-fg-muted">
                    {basis === "day"
                      ? `7-day trend ending ${activeDateVal}`
                      : `Daily progression across ${data.rangeLabel}`}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  {(
                    [
                      { id: "workPct", label: "Work %" },
                      { id: "reels", label: "Reels" },
                      { id: "stories", label: "Stories" },
                    ] as const
                  ).map((tm) => (
                    <button
                      key={tm.id}
                      type="button"
                      onClick={() => setTrendMetric(tm.id)}
                      className={`inline-flex h-7 items-center rounded-md px-2.5 font-semibold transition-all ${
                        trendMetric === tm.id ? "seg-item-active" : "seg-item"
                      }`}
                    >
                      {tm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-[240px] w-full">
                {trendData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                    No trend data available for this period.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={trendData}
                      margin={{ top: 8, right: 10, left: -14, bottom: 2 }}
                    >
                      <defs>
                        {comparedItems.map((p, idx) => (
                          <linearGradient
                            key={p.pageId}
                            id={`trendFill-${idx}`}
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor={SERIES_COLORS[idx % SERIES_COLORS.length]}
                              stopOpacity={0.32}
                            />
                            <stop
                              offset="95%"
                              stopColor={SERIES_COLORS[idx % SERIES_COLORS.length]}
                              stopOpacity={0.02}
                            />
                          </linearGradient>
                        ))}
                      </defs>
                      <CartesianGrid
                        stroke="var(--chart-grid)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: "var(--text-faint)", fontSize: 11 }}
                        axisLine={{ stroke: "var(--border)" }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: "var(--text-faint)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        unit={trendMetric === "workPct" ? "%" : ""}
                      />
                      {trendMetric === "workPct" && (
                        <ReferenceLine
                          y={100}
                          stroke="var(--success)"
                          strokeDasharray="4 4"
                          strokeOpacity={0.5}
                        />
                      )}
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--surface-3)",
                          border: "1px solid var(--border-strong)",
                          borderRadius: "10px",
                          color: "var(--text)",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "11.5px" }} />
                      {comparedItems.map((p, idx) => (
                        <Area
                          key={p.pageId}
                          type="monotone"
                          dataKey={p.pageId}
                          name={p.cityName}
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fill={`url(#trendFill-${idx})`}
                          strokeWidth={2.25}
                          dot={{ r: 3 }}
                          activeDot={{ r: 5 }}
                        />
                      ))}
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Right: Side-by-Side Execution Bar Comparison */}
            <div className="card-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[14px] font-semibold text-fg">
                    Target &amp; Volume Comparison
                  </h3>
                  <p className="text-[11.5px] text-fg-muted">
                    Visual breakdown across {data.rangeLabel}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setBarMetric("target")}
                    className={`inline-flex h-7 items-center rounded-md px-2.5 font-semibold transition-all ${
                      barMetric === "target" ? "seg-item-active" : "seg-item"
                    }`}
                  >
                    Target %
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarMetric("volume")}
                    className={`inline-flex h-7 items-center rounded-md px-2.5 font-semibold transition-all ${
                      barMetric === "volume" ? "seg-item-active" : "seg-item"
                    }`}
                  >
                    Volume
                  </button>
                </div>
              </div>

              <div className="h-[240px] w-full">
                {barData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                    No comparison data available.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={barData}
                      margin={{ top: 8, right: 10, left: -14, bottom: 2 }}
                      barGap={8}
                    >
                      <CartesianGrid
                        stroke="var(--chart-grid)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                        axisLine={{ stroke: "var(--border)" }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: "var(--text-faint)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        unit={barMetric === "target" ? "%" : ""}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--surface-3)",
                          border: "1px solid var(--border-strong)",
                          borderRadius: "10px",
                          color: "var(--text)",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "11.5px" }} />
                      {barMetric === "target" ? (
                        <>
                          <Bar
                            dataKey="Stories %"
                            fill="var(--primary)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                          <Bar
                            dataKey="Reels %"
                            fill="var(--info)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                          <Bar
                            dataKey="Work %"
                            fill="var(--success)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                        </>
                      ) : (
                        <>
                          <Bar
                            dataKey="Stories"
                            fill="var(--primary)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                          <Bar
                            dataKey="Reels"
                            fill="var(--info)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                          <Bar
                            dataKey="Posts"
                            fill="var(--warning)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={42}
                          />
                        </>
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          </div>

          {/* 5. SECTION 3: CLEAN 8-COLUMN COMPLETE RANKING & EXECUTION TABLE (AT THE BOTTOM, ZERO OVERFLOW!) */}
          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <Layers className="h-4 w-4 text-primary-light" />
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold text-fg">
                    Complete {isPersonMode ? "Team" : "Fleet"} Execution Ranking
                  </h2>
                  <p className="text-[11.5px] text-fg-muted">
                    {filteredRows.length} of {activeDataset.length}{" "}
                    {entityPlural.toLowerCase()} · Check any row to pin into Side-by-Side Comparison &amp; Charts above
                  </p>
                </div>
              </div>
              <span className="rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold tabular-nums text-fg-muted">
                Pinned: {comparedItems.length}/4
              </span>
            </div>

            {filteredRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-fg-muted">
                No {entityPlural.toLowerCase()} match your active filters.{" "}
                <button
                  type="button"
                  onClick={() => {
                    setFilterIds([]);
                    setPerfFilter("all");
                  }}
                  className="font-semibold text-primary-light hover:underline"
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle whitespace-nowrap">
                      <th className="w-12 px-4 py-3 text-center">Compare</th>
                      <th className="w-16 px-3 py-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("overall")}
                          className="inline-flex items-center gap-1 hover:text-fg"
                        >
                          Rank
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="min-w-[200px] px-3 py-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("cityName")}
                          className="inline-flex items-center gap-1 hover:text-fg"
                        >
                          {isPersonMode ? "Person & Pages" : "Page & Handler"}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compositeScore")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Score
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compliancePct")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Compliance &amp; Missed
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("storiesCount")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Stories
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("reelsCount")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Reels &amp; Posts
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalViews")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Views &amp; Top Reel
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border bg-surface">
                    {filteredRows.map((r) => {
                      const pinnedIdx = compareIds.indexOf(r.pageId);
                      const isPinned = pinnedIdx !== -1;
                      const postsSummary = formatPostsCarouselsSummary(
                        r.carouselsCount,
                        r.singlePostsCount
                      );
                      return (
                        <tr
                          key={r.pageId}
                          className={`transition-colors duration-150 hover:bg-surface-3 ${
                            isPinned ? "bg-primary-soft/15" : ""
                          }`}
                        >
                          <td className="px-4 py-3.5 text-center">
                            <input
                              type="checkbox"
                              checked={isPinned}
                              onChange={() => togglePin(r.pageId)}
                              aria-label={`Compare ${r.cityName}`}
                              className="h-3.5 w-3.5 cursor-pointer rounded border-border-strong accent-primary"
                            />
                          </td>
                          <td className="px-3 py-3.5">
                            <RankBadge rank={r.ranks.overall} />
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex items-center gap-1.5">
                              {isPinned && (
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${SERIES_DOT_CLASSES[pinnedIdx % SERIES_DOT_CLASSES.length]}`}
                                />
                              )}
                              {isPersonMode ? (
                                <span className="text-[13px] font-semibold text-fg">
                                  {r.cityName}
                                </span>
                              ) : (
                                <Link
                                  href={`/pages/${r.pageId}`}
                                  className="text-[13px] font-semibold text-fg transition-colors hover:text-primary-light"
                                >
                                  {r.cityName}
                                </Link>
                              )}
                              {r.status !== "active" && (
                                <PageStatusChip status={r.status} />
                              )}
                            </div>
                            <div className="mt-0.5 max-w-[260px] truncate text-[11px] text-fg-muted">
                              {!isPersonMode && r.username ? `@${r.username} · ` : ""}
                              {r.ownerLabel}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="text-[13px] font-bold text-primary-light">
                              {r.compositeScore}
                              <span className="text-[10.5px] font-normal text-fg-subtle">
                                /100
                              </span>
                            </div>
                            <div className="ml-auto mt-1.5 h-1.5 w-16 overflow-hidden rounded-full bg-surface-3">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${Math.max(4, r.compositeScore)}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="flex items-center justify-end gap-1.5">
                              <span
                                className={`font-semibold ${
                                  r.compliancePct !== null && r.compliancePct >= 80
                                    ? "text-success"
                                    : r.compliancePct !== null && r.compliancePct >= 50
                                      ? "text-warning"
                                      : "text-danger"
                                }`}
                              >
                                {formatPct(r.compliancePct)}
                              </span>
                              <span className="text-[11px] text-fg-subtle">
                                ({r.daysComplete}/{r.countableDays}d)
                              </span>
                            </div>
                            <div className="mt-1 flex items-center justify-end gap-1.5">
                              <span
                                className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  r.daysMissed === 0
                                    ? "bg-success-soft text-success"
                                    : "bg-danger-soft text-danger"
                                }`}
                              >
                                {r.daysMissed} missed
                              </span>
                              {r.currentStreak > 0 && (
                                <span className="inline-flex items-center text-[10.5px] font-semibold text-warning">
                                  <Flame className="h-3 w-3" />
                                  {r.currentStreak}d
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatNumber(r.storiesCount)}
                              <span className="ml-1 text-[10.5px] font-normal text-fg-subtle">
                                / {formatNumber(r.storiesTarget)}
                              </span>
                            </div>
                            <div className="ml-auto mt-1.5 flex items-center justify-end gap-1.5">
                              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3">
                                <div
                                  className="h-full rounded-full bg-primary"
                                  style={{
                                    width: `${Math.min(100, r.storiesPct)}%`,
                                  }}
                                />
                              </div>
                              <span className="text-[10.5px] text-fg-muted">
                                {r.storiesPct}%
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatNumber(r.reelsCount)} Reels
                              {postsSummary && (
                                <span className="ml-1 text-[10.5px] font-medium text-info">
                                  · +{postsSummary}
                                </span>
                              )}
                            </div>
                            <div className="ml-auto mt-1.5 flex items-center justify-end gap-1.5">
                              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-3">
                                <div
                                  className="h-full rounded-full bg-info"
                                  style={{
                                    width: `${Math.min(100, r.reelsPct)}%`,
                                  }}
                                />
                              </div>
                              <span className="text-[10.5px] text-fg-muted">
                                {r.reelsPct}%
                              </span>
                            </div>
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatCompact(r.totalViews)}
                              {r.followersGained !== null && (
                                <span
                                  className={`ml-1.5 text-[10.5px] font-semibold ${
                                    r.followersGained >= 0
                                      ? "text-success"
                                      : "text-danger"
                                  }`}
                                >
                                  {r.followersGained >= 0 ? "+" : ""}
                                  {formatNumber(r.followersGained)} flw
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center justify-end">
                              {r.topReel?.permalink ? (
                                <a
                                  href={r.topReel.permalink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium text-fg-muted transition-colors hover:border-primary-border hover:bg-primary-soft hover:text-fg"
                                >
                                  <Film className="h-2.5 w-2.5 text-primary-light" />
                                  <span className="font-mono">
                                    /
                                    {(
                                      extractReelShortCode(r.topReel.permalink) ||
                                      "Reel"
                                    ).slice(0, 6)}
                                  </span>
                                  <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                                </a>
                              ) : (
                                <span className="text-[10.5px] text-fg-subtle">
                                  No reel in period
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  <tfoot>
                    <tr className="border-t border-border-strong bg-surface-2 font-semibold text-fg">
                      <td className="px-4 py-3 text-center text-fg-subtle">—</td>
                      <td className="px-3 py-3 text-[10.5px] uppercase tracking-wider text-fg-subtle">
                        Avg
                      </td>
                      <td className="px-3 py-3">
                        Fleet Benchmark ({data.fleetBenchmarks.totalPages}{" "}
                        {data.fleetBenchmarks.totalPages === 1 ? "page" : "pages"} ·{" "}
                        {data.fleetBenchmarks.totalHandlers}{" "}
                        {data.fleetBenchmarks.totalHandlers === 1 ? "person" : "people"})
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-primary-light">
                        {data.fleetBenchmarks.avgCompositeScore}/100
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatPct(data.fleetBenchmarks.avgCompliancePct)} ·{" "}
                        <span className="text-fg-muted">
                          {data.fleetBenchmarks.avgMissedDays} missed avg
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalStories)} total
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalReels)} total
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums">
                        {formatCompact(data.fleetBenchmarks.totalViews)}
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
