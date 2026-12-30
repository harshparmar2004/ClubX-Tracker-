"use client";

import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Award,
  BarChart3,
  Building2,
  Check,
  CheckCircle2,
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
  Search,
  Sparkles,
  TrendingUp,
  Trophy,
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
import { MetricCard } from "@/components/ui/MetricCard";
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

type CompareRange = "day" | "7d" | "month" | "all";
type CompareEntity = "person" | "page";
type TrendMetric = "workPct" | "reels" | "stories" | "views";
type BarMetric = "execution" | "volume" | "score";
type PerfFilter = "all" | "active" | "strong" | "below80" | "missed";

type SortKey =
  | "overall"
  | "compositeScore"
  | "compliancePct"
  | "avgDailyWorkPct"
  | "totalViews"
  | "avgViewsPerReel"
  | "reelsCount"
  | "storiesCount"
  | "postsCount"
  | "followersGained"
  | "totalLikes"
  | "engagementRatePct"
  | "daysMissed"
  | "currentStreak"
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
  managedPageIds?: string[];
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
  reelOnlyViews: number | null;
  feedPostViews: number | null;
  viewsGained: number | null;
  avgViewsPerReel: number | null;
  totalReach: number | null;
  totalLikes: number | null;
  totalComments: number | null;
  totalShares: number | null;
  totalSaved: number | null;
  totalEngagements: number | null;
  engagementRatePct: number | null;
  followersStart: number | null;
  followersEnd: number | null;
  followersGained: number | null;
  followerGrowthPct: number | null;
  monthlyViewsTarget: number | null;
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
  range: CompareRange;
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
  { value: "totalViews", label: "Total Views" },
  { value: "avgViewsPerReel", label: "Avg Views / Reel" },
  { value: "reelsCount", label: "Reels Published" },
  { value: "storiesCount", label: "Stories Shared" },
  { value: "postsCount", label: "Posts / Carousels" },
  { value: "followersGained", label: "Followers Gained" },
  { value: "totalLikes", label: "Total Likes" },
  { value: "engagementRatePct", label: "Engagement Rate" },
  { value: "daysMissed", label: "Missed Days" },
  { value: "currentStreak", label: "Complete Streak" },
  { value: "cityName", label: "Name (A–Z)" },
];

function RankPill({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-6 min-w-[28px] items-center justify-center gap-0.5 rounded-md border border-warning-border bg-warning-soft px-1.5 text-[11px] font-bold tabular-nums text-warning glow-chip-warning">
        <Crown className="h-3 w-3" />
        1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-6 min-w-[26px] items-center justify-center rounded-md border border-primary-border bg-primary-soft px-1.5 text-[11px] font-bold tabular-nums text-primary-light">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-6 min-w-[26px] items-center justify-center rounded-md border border-success-border bg-success-soft px-1.5 text-[11px] font-bold tabular-nums text-success">
        #3
      </span>
    );
  }
  return (
    <span className="inline-flex h-6 min-w-[26px] items-center justify-center rounded-md border border-border bg-surface-2 px-1.5 text-[11px] font-semibold tabular-nums text-fg-muted">
      #{rank}
    </span>
  );
}

function formatSignedDelta(
  diff: number | null,
  unit: "pct" | "num" | "compact" | "dec" = "num"
): string {
  if (diff === null || !Number.isFinite(diff)) return "—";
  if (diff === 0) return "Tied";
  const sign = diff > 0 ? "+" : "-";
  const abs = Math.abs(diff);
  if (unit === "pct") return `${sign}${Math.round(abs * 10) / 10}%`;
  if (unit === "dec") return `${sign}${Math.round(abs * 10) / 10}`;
  if (unit === "compact") return `${sign}${formatCompact(abs)}`;
  return `${sign}${formatNumber(Math.round(abs))}`;
}

export default function ComparePagesPage() {
  const now = useMemo(() => new Date(), []);
  const [entityMode, setEntityMode] = useState<CompareEntity>("page");
  const [range, setRange] = useState<CompareRange>("month");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);

  const initialUrl = `/api/compare?range=month&year=${now.getFullYear()}&month=${now.getMonth() + 1}`;
  const [data, setData] = useState<CompareApiResponse | null>(() =>
    getCachedJson<CompareApiResponse>(initialUrl)
  );
  const [loading, setLoading] = useState<boolean>(!data);

  // Filters & sorting
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [perfFilter, setPerfFilter] = useState<PerfFilter>("all");
  const [filterIds, setFilterIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("overall");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("workPct");
  const [barMetric, setBarMetric] = useState<BarMetric>("execution");
  const [showFleetAvgCol, setShowFleetAvgCol] = useState<boolean>(true);

  // Pinned IDs for Head-to-Head & Visual Trends (up to 4)
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ range });
    if (range === "month") {
      qs.set("year", String(year));
      qs.set("month", String(month));
    } else if (range === "day" && selectedDate) {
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
  }, [range, year, month, selectedDate]);

  useEffect(() => {
    void load();
  }, [load]);

  // Active dataset switches seamlessly between Pages and People (Handlers)
  const activeDataset = useMemo(() => {
    if (!data) return [];
    return entityMode === "person" ? data.handlerRows : data.rows;
  }, [data, entityMode]);

  // Reset entity-specific selections cleanly when switching between By Page and By Person
  useEffect(() => {
    setFilterIds([]);
    if (entityMode === "person") setOwnerFilter("");
    if (activeDataset.length === 0) {
      setCompareIds([]);
      return;
    }
    setCompareIds(
      activeDataset.slice(0, Math.min(2, activeDataset.length)).map((r) => r.pageId)
    );
  }, [entityMode, activeDataset.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep compareIds valid whenever data refreshes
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

  const owners = useMemo(() => {
    if (!data) return [];
    return Array.from(
      new Set(data.rows.map((r) => r.ownerLabel).filter(Boolean))
    ).sort();
  }, [data]);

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

  const filteredAndSortedRows = useMemo(() => {
    const q = search.trim().toLowerCase();

    const filtered = activeDataset.filter((r) => {
      if (filterIds.length > 0 && !filterIds.includes(r.pageId)) {
        return false;
      }
      if (entityMode === "page" && ownerFilter && r.ownerLabel !== ownerFilter) {
        return false;
      }
      if (perfFilter === "active" && r.status !== "active") return false;
      if (perfFilter === "strong" && (r.compliancePct ?? -1) < 80) return false;
      if (
        perfFilter === "below80" &&
        (r.compliancePct === null || r.compliancePct >= 80)
      ) {
        return false;
      }
      if (perfFilter === "missed" && r.daysMissed === 0) return false;
      if (!q) return true;
      return (
        r.cityName.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q) ||
        r.ownerLabel.toLowerCase().includes(q)
      );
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
          case "totalViews":
            return row.totalViews;
          case "avgViewsPerReel":
            return row.avgViewsPerReel;
          case "reelsCount":
            return row.reelsCount;
          case "storiesCount":
            return row.storiesCount;
          case "postsCount":
            return row.postsCount;
          case "followersGained":
            return row.followersGained;
          case "totalLikes":
            return row.totalLikes;
          case "engagementRatePct":
            return row.engagementRatePct;
          case "daysMissed":
            return row.daysMissed;
          case "currentStreak":
            return row.currentStreak;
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
  }, [activeDataset, filterIds, entityMode, ownerFilter, perfFilter, search, sortBy, sortDir]);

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

  const toggleComparePin = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== id);
      }
      if (prev.length >= 4) {
        return [...prev.slice(0, 3), id];
      }
      return [...prev, id];
    });
  };

  const replaceCompareSlot = (slotIdx: number, newId: string) => {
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

  const addCompareSlot = () => {
    if (compareIds.length >= 4) return;
    const candidate = activeDataset.find((r) => !compareIds.includes(r.pageId));
    if (candidate) {
      setCompareIds((prev) => [...prev, candidate.pageId]);
    }
  };

  const removeCompareSlot = (slotIdx: number) => {
    setCompareIds((prev) =>
      prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== slotIdx)
    );
  };

  const swapFirstTwo = () => {
    setCompareIds((prev) => {
      if (prev.length < 2) return prev;
      return [prev[1], prev[0], ...prev.slice(2)];
    });
  };

  // Visual Trend 1: Day-by-Day Area/Line Trend (7-day momentum in Daily mode, full month/range in Monthly)
  const trendChartData = useMemo(() => {
    if (!data || comparedItems.length === 0) return [];
    return data.chartDateKeys.map((dk, idx) => {
      const entry: Record<string, string | number> = {
        date: dk,
        label: dk.slice(5),
      };
      for (const p of comparedItems) {
        const pt = p.dailySeries[idx];
        entry[p.pageId] =
          trendMetric === "workPct"
            ? (pt?.workPct ?? 0)
            : trendMetric === "reels"
              ? (pt?.reels ?? 0)
              : trendMetric === "stories"
                ? (pt?.stories ?? 0)
                : (pt?.views ?? 0);
      }
      return entry;
    });
  }, [data, comparedItems, trendMetric]);

  // Visual Trend 2: Side-by-Side Execution / Volume / Score Bar Chart across all filtered rows (up to top 10)
  const barChartRows = useMemo(() => {
    const source =
      filteredAndSortedRows.length > 0 ? filteredAndSortedRows : comparedItems;
    return source.slice(0, 10).map((r) => ({
      name:
        r.cityName.length > 15 ? `${r.cityName.slice(0, 14)}…` : r.cityName,
      fullName: r.cityName,
      "Stories %": Math.min(100, r.storiesPct),
      "Reels %": Math.min(100, r.reelsPct),
      "Work %": r.avgDailyWorkPct ?? r.today.workPct,
      Stories: r.storiesCount,
      Reels: r.reelsCount,
      Posts: r.postsCount,
      Score: r.compositeScore,
      Compliance: r.compliancePct ?? 0,
    }));
  }, [filteredAndSortedRows, comparedItems]);

  // Head-to-head metric definitions
  const h2hMetrics = useMemo(() => {
    if (!data) return [];
    const fb = data.fleetBenchmarks;
    return [
      {
        key: "score",
        label: "Performance Score",
        sub: "Overall 0–100 index",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.compositeScore,
        format: (r: CompareRow) => `${r.compositeScore}/100`,
        fleetVal: fb.avgCompositeScore,
        fleetLabel: `${fb.avgCompositeScore}/100`,
      },
      {
        key: "compliance",
        label: "Compliance Rate",
        sub: "Days meeting full target",
        lowerIsBetter: false,
        unit: "pct" as const,
        getVal: (r: CompareRow) => r.compliancePct,
        format: (r: CompareRow) =>
          `${formatPct(r.compliancePct)} (${r.daysComplete}/${r.countableDays}d)`,
        fleetVal: fb.avgCompliancePct,
        fleetLabel: formatPct(fb.avgCompliancePct),
      },
      {
        key: "workPct",
        label: range === "day" ? "Daily Work %" : "Avg Daily Work %",
        sub: "Stories + Reels completion",
        lowerIsBetter: false,
        unit: "pct" as const,
        getVal: (r: CompareRow) => r.avgDailyWorkPct,
        format: (r: CompareRow) => formatPct(r.avgDailyWorkPct),
        fleetVal: fb.avgDailyWorkPct,
        fleetLabel: formatPct(fb.avgDailyWorkPct),
      },
      {
        key: "stories",
        label: "Stories Shared",
        sub: "Total vs target",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.storiesCount,
        format: (r: CompareRow) =>
          `${formatNumber(r.storiesCount)}/${formatNumber(r.storiesTarget)} (${r.storiesPct}%)`,
        fleetVal: fb.avgStories,
        fleetLabel: `${formatNumber(fb.avgStories)} avg`,
      },
      {
        key: "reels",
        label: "Reels Published",
        sub: "Total vs target",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.reelsCount,
        format: (r: CompareRow) =>
          `${formatNumber(r.reelsCount)}/${formatNumber(r.reelsTarget)} (${r.reelsPct}%)`,
        fleetVal: fb.avgReels,
        fleetLabel: `${formatNumber(fb.avgReels)} avg`,
      },
      {
        key: "posts",
        label: "Posts & Carousels",
        sub: "Extra feed uploads",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.postsCount,
        format: (r: CompareRow) =>
          r.postsCount > 0
            ? formatPostsCarouselsSummary(r.carouselsCount, r.singlePostsCount)
            : "0",
        fleetVal: fb.avgPosts,
        fleetLabel: `${formatNumber(fb.avgPosts)} avg`,
      },
      {
        key: "missed",
        label: "Missed Days",
        sub: "Lower is better (0-post days)",
        lowerIsBetter: true,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.daysMissed,
        format: (r: CompareRow) =>
          `${r.daysMissed} ${r.daysMissed === 1 ? "day" : "days"}`,
        fleetVal: fb.avgMissedDays,
        fleetLabel: `${fb.avgMissedDays} avg`,
      },
      {
        key: "views",
        label: "Total Views",
        sub: "Views on period content",
        lowerIsBetter: false,
        unit: "compact" as const,
        getVal: (r: CompareRow) => r.totalViews,
        format: (r: CompareRow) => formatCompact(r.totalViews),
        fleetVal: fb.avgViews,
        fleetLabel: formatCompact(fb.avgViews),
      },
      {
        key: "avgViews",
        label: "Avg Views / Reel",
        sub: "Per-reel efficiency",
        lowerIsBetter: false,
        unit: "compact" as const,
        getVal: (r: CompareRow) => r.avgViewsPerReel,
        format: (r: CompareRow) => formatCompact(r.avgViewsPerReel),
        fleetVal: fb.avgViewsPerReel,
        fleetLabel: formatCompact(fb.avgViewsPerReel),
      },
      {
        key: "followers",
        label: "Followers Gained",
        sub: "Net growth in period",
        lowerIsBetter: false,
        unit: "num" as const,
        getVal: (r: CompareRow) => r.followersGained,
        format: (r: CompareRow) =>
          r.followersGained !== null
            ? `${r.followersGained >= 0 ? "+" : ""}${formatNumber(r.followersGained)}`
            : r.followersEnd !== null
              ? formatCompact(r.followersEnd)
              : "—",
        fleetVal: fb.avgFollowersGained,
        fleetLabel:
          fb.avgFollowersGained !== null
            ? `${fb.avgFollowersGained >= 0 ? "+" : ""}${formatNumber(fb.avgFollowersGained)}`
            : "—",
      },
      {
        key: "engagement",
        label: "Likes & Engagement",
        sub: "Likes & engagement rate",
        lowerIsBetter: false,
        unit: "compact" as const,
        getVal: (r: CompareRow) => r.totalLikes,
        format: (r: CompareRow) =>
          r.totalLikes !== null
            ? `${formatCompact(r.totalLikes)} likes${r.engagementRatePct !== null ? ` · ${r.engagementRatePct}% ER` : ""}`
            : "—",
        fleetVal: fb.avgLikes,
        fleetLabel:
          fb.avgLikes !== null ? `${formatCompact(fb.avgLikes)} avg` : "—",
      },
    ];
  }, [data, range]);

  const metricsWonByItem = useMemo(() => {
    const wins = new Map<string, number>();
    for (const p of comparedItems) wins.set(p.pageId, 0);
    if (comparedItems.length < 2) return wins;

    for (const m of h2hMetrics) {
      const vals = comparedItems
        .map((p) => ({ id: p.pageId, v: m.getVal(p) }))
        .filter((x): x is { id: string; v: number } => x.v !== null);
      if (vals.length < 2) continue;
      const best = m.lowerIsBetter
        ? Math.min(...vals.map((x) => x.v))
        : Math.max(...vals.map((x) => x.v));
      if (vals.every((x) => x.v === best)) continue;
      for (const x of vals) {
        if (x.v === best) wins.set(x.id, (wins.get(x.id) ?? 0) + 1);
      }
    }
    return wins;
  }, [comparedItems, h2hMetrics]);

  const handleExportCsv = () => {
    if (!data) return;
    const isPerson = entityMode === "person";
    const headers = [
      "Rank",
      isPerson ? "Person / Handler" : "Page",
      isPerson ? "Pages Managed" : "Username",
      isPerson ? "Page Count" : "Handler",
      "Score",
      "Compliance %",
      "Days Complete",
      "Days Partial",
      "Days Missed",
      "Countable Days",
      "Daily Work %",
      "Stories",
      "Stories Target",
      "Reels",
      "Reels Target",
      "Posts & Carousels",
      "Total Views",
      "Avg Views / Reel",
      "Followers Gained",
      "Total Likes",
      "Engagement Rate %",
    ];
    const lines = filteredAndSortedRows.map((r) => [
      r.ranks.overall,
      r.cityName,
      isPerson ? r.ownerLabel : r.username ? `@${r.username}` : "",
      isPerson ? r.pagesCount ?? 1 : r.ownerLabel,
      r.compositeScore,
      r.compliancePct ?? "",
      r.daysComplete,
      r.daysPartial,
      r.daysMissed,
      r.countableDays,
      r.avgDailyWorkPct ?? "",
      r.storiesCount,
      r.storiesTarget,
      r.reelsCount,
      r.reelsTarget,
      r.postsCount,
      r.totalViews ?? "",
      r.avgViewsPerReel ?? "",
      r.followersGained ?? "",
      r.totalLikes ?? "",
      r.engagementRatePct ?? "",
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
    a.download = `clubx-compare-${entityMode}-${data.startDateKey}-to-${data.endDateKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetFilters = () => {
    setSearch("");
    setOwnerFilter("");
    setPerfFilter("all");
    setFilterIds([]);
    setSortBy("overall");
    setSortDir("asc");
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const isPersonMode = entityMode === "person";
  const entityNoun = isPersonMode ? "Person" : "Page";
  const entityNounPlural = isPersonMode ? "People" : "Pages";

  const hasActiveFilters =
    Boolean(search.trim()) ||
    Boolean(ownerFilter) ||
    perfFilter !== "all" ||
    filterIds.length > 0;

  const topItem = filteredAndSortedRows[0] ?? activeDataset[0] ?? null;
  const scopedStories = filteredAndSortedRows.reduce(
    (s, r) => s + r.storiesCount,
    0
  );
  const scopedReels = filteredAndSortedRows.reduce(
    (s, r) => s + r.reelsCount,
    0
  );
  const scopedPosts = filteredAndSortedRows.reduce(
    (s, r) => s + r.postsCount,
    0
  );
  const scopedViewsValid = filteredAndSortedRows.filter(
    (r) => r.totalViews !== null
  );
  const scopedTotalViews =
    scopedViewsValid.length > 0
      ? scopedViewsValid.reduce((s, r) => s + (r.totalViews ?? 0), 0)
      : null;
  const scopedAvgScore =
    filteredAndSortedRows.length > 0
      ? Math.round(
          filteredAndSortedRows.reduce((s, r) => s + r.compositeScore, 0) /
            filteredAndSortedRows.length
        )
      : 0;
  const scopedCompVals = filteredAndSortedRows
    .map((r) => r.compliancePct)
    .filter((v): v is number => v !== null);
  const scopedAvgCompliance =
    scopedCompVals.length > 0
      ? Math.round(
          (scopedCompVals.reduce((s, v) => s + v, 0) / scopedCompVals.length) *
            10
        ) / 10
      : null;

  const years = Array.from(
    new Set([
      ...(data.availableYears ?? []),
      now.getFullYear() - 1,
      now.getFullYear(),
      now.getFullYear() + 1,
    ])
  ).sort((a, b) => b - a);

  const showDeltaColumn =
    comparedItems.length === 2 ||
    (comparedItems.length === 1 && showFleetAvgCol);

  const activeDateVal = selectedDate || data.selectedDateKey || data.todayKey;

  return (
    <div className="space-y-4">
      {/* 1. Unified 64px Top Header */}
      <PageHeaderBar
        title="Page & Team Comparison"
        badges={
          <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-fg-muted">
            {data.rangeLabel}
          </span>
        }
        subtitle={`Easy ${isPersonMode ? "person-by-person" : "page-by-page"} performance comparison · Daily & Monthly filters · Visual trends & full ranking matrix`}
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

      {/* 2. Super-Easy Top Filter Bar: By Person/Page | Daily/Monthly Basis | Filters & Sort */}
      <div className="card-panel z-20 space-y-2.5 p-3">
        {/* Row 1: Entity Switch (By Page / By Person) + Time Basis (Daily / 7d / Monthly / All) + Date/Month Stepper */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Compare By Page vs By Person (Handler) */}
          <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
            <button
              type="button"
              onClick={() => setEntityMode("page")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold whitespace-nowrap transition-all duration-150 ${
                entityMode === "page" ? "seg-item-active" : "seg-item"
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              By Page ({data.rows.length})
            </button>
            <button
              type="button"
              onClick={() => setEntityMode("person")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold whitespace-nowrap transition-all duration-150 ${
                entityMode === "person" ? "seg-item-active" : "seg-item"
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              By Person ({data.handlerRows.length})
            </button>
          </div>

          <span aria-hidden="true" className="hidden h-5 w-px bg-border sm:inline-block" />

          {/* Daily & Monthly Basis Filter */}
          <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
            {(
              [
                { id: "day", label: "Daily" },
                { id: "7d", label: "7 Days" },
                { id: "month", label: "Monthly" },
                { id: "all", label: "All Time" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`inline-flex h-7 items-center rounded-md px-2.5 font-semibold whitespace-nowrap transition-all duration-150 ${
                  range === opt.id ? "seg-item-active" : "seg-item"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Daily Date Stepper when Daily basis is active */}
          {range === "day" && (
            <div className="inline-flex h-9 items-center gap-1 rounded-lg border border-border-strong bg-surface-2 px-1 text-xs">
              <button
                type="button"
                onClick={() => shiftDay(-1)}
                aria-label="Previous day"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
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
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {activeDateVal !== data.todayKey && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(data.todayKey)}
                  className="ml-0.5 rounded-md border border-primary-border bg-primary-soft px-2 py-1 text-[11px] font-semibold text-primary-light hover:bg-surface-3 hover:text-fg"
                >
                  Today
                </button>
              )}
            </div>
          )}

          {/* Month / Year Stepper when Monthly basis is active */}
          {range === "month" && (
            <div className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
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
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Sort By + Direction */}
          <div className="ml-auto flex items-center gap-1.5">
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
              aria-label="Sort by"
              className="input-dark h-9 rounded-lg px-2.5 text-xs font-medium"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Sort: {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
              title={
                sortDir === "desc"
                  ? "Descending (High to Low)"
                  : "Ascending (Low to High)"
              }
              className="btn-secondary-dark inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
            >
              {sortDir === "desc" ? (
                <ArrowDown className="h-3.5 w-3.5 text-primary-light" />
              ) : (
                <ArrowUp className="h-3.5 w-3.5 text-primary-light" />
              )}
              <span className="hidden sm:inline">
                {sortDir === "desc" ? "High→Low" : "Low→High"}
              </span>
            </button>
          </div>
        </div>

        {/* Row 2: Search + Multi-Select Picker + Handler Filter + Performance Status Filter + Fleet Avg Toggle */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
          <div className="relative min-w-[210px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                isPersonMode
                  ? "Search person / handler or managed pages..."
                  : "Search page name, @handle, or handler..."
              }
              className="input-dark h-8 w-full rounded-lg pl-8 pr-3 text-xs"
            />
          </div>

          {/* Vertical Multi-Select Filter Picker */}
          <div className="relative" ref={pickerRef}>
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-all duration-150 ${
                filterIds.length > 0
                  ? "chip-filter-active"
                  : "btn-secondary-dark text-fg"
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>
                {filterIds.length > 0
                  ? `${entityNounPlural} (${filterIds.length})`
                  : `All ${entityNounPlural} (${activeDataset.length})`}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${
                  pickerOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {pickerOpen && (
              <div className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl">
                <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                    Filter {entityNounPlural} ({activeDataset.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setFilterIds(activeDataset.map((r) => r.pageId))
                      }
                      className="font-semibold text-primary-light hover:underline"
                    >
                      All
                    </button>
                    {activeDataset.length >= 4 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFilterIds(
                            activeDataset.slice(0, 4).map((r) => r.pageId)
                          )
                        }
                        className="font-semibold text-primary-light hover:underline"
                      >
                        Top 4
                      </button>
                    )}
                    {filterIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterIds([])}
                        className="text-fg-muted hover:text-fg"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-72 flex flex-col gap-0.5 overflow-y-auto p-1.5">
                  {activeDataset.map((r) => {
                    const checked = filterIds.includes(r.pageId);
                    return (
                      <label
                        key={r.pageId}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors ${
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
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-fg">
                              #{r.ranks.overall} {r.cityName}
                            </span>
                            <span className="block truncate text-[10.5px] text-fg-subtle">
                              {r.ownerLabel}
                            </span>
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
            )}
          </div>

          {/* Handler Filter (only when viewing By Page) */}
          {!isPersonMode && (
            <select
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
              aria-label="Filter by handler"
              className="input-dark h-8 rounded-lg px-2.5 text-xs font-medium"
            >
              <option value="">All People ({owners.length})</option>
              {owners.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          )}

          {/* Performance Filter */}
          <select
            value={perfFilter}
            onChange={(e) => setPerfFilter(e.target.value as PerfFilter)}
            aria-label="Filter by status"
            className="input-dark h-8 rounded-lg px-2.5 text-xs font-medium"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active Only</option>
            <option value="strong">Strong (≥80% Compliance)</option>
            <option value="below80">Below 80% Compliance</option>
            <option value="missed">Has Missed Days</option>
          </select>

          <button
            type="button"
            onClick={() => setShowFleetAvgCol((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-all ${
              showFleetAvgCol ? "chip-filter-active" : "chip-filter"
            }`}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Fleet Avg
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-secondary-dark inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
            >
              <X className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* 3. Scoped 4-Card Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          label={`#1 Top ${entityNoun}`}
          value={topItem ? topItem.cityName : "—"}
          badge={topItem ? `Score ${topItem.compositeScore}` : undefined}
          subtext={
            topItem
              ? `${formatPct(topItem.compliancePct)} compliance · ${topItem.reelsCount} reels · ${topItem.storiesCount} stories`
              : "Connect pages to rank"
          }
          tone="success"
          icon={<Trophy className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Avg Performance Score"
          value={`${scopedAvgScore}/100`}
          badge={
            scopedAvgCompliance !== null ? `${scopedAvgCompliance}% SLA` : undefined
          }
          subtext={`Across ${filteredAndSortedRows.length} ${filteredAndSortedRows.length === 1 ? entityNoun.toLowerCase() : entityNounPlural.toLowerCase()}`}
          tone="accent"
          icon={<Award className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Total Output"
          value={`${formatNumber(scopedReels)} Reels`}
          badge={`${formatNumber(scopedStories)} Stories`}
          subtext={
            scopedPosts > 0
              ? `+${formatNumber(scopedPosts)} Carousels & Posts · ${data.rangeLabel}`
              : `Combined volume · ${data.rangeLabel}`
          }
          tone="accent"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Combined Views"
          value={formatCompact(scopedTotalViews)}
          badge={data.rangeLabel}
          subtext={
            scopedTotalViews !== null && scopedReels > 0
              ? `Avg ${formatCompact(Math.round(scopedTotalViews / scopedReels))} / reel`
              : "Awaiting Meta reel insights"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
      </div>

      {activeDataset.length === 0 ? (
        <EmptyState
          title="No Instagram pages connected yet"
          description="Connect your city pages in Settings → Accounts to compare rankings, compliance, stories, reels, and views side-by-side."
        />
      ) : (
        <>
          {/* 4. FULL FLEET RANKING & COMPARISON MATRIX (Front & Center for instant overview of EVERY page/person!) */}
          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary-light" />
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-fg">
                    Full {isPersonMode ? "Team Member" : "Fleet"} Ranking &amp; Comparison Matrix
                  </h2>
                  <p className="text-[11px] text-fg-muted">
                    Showing {filteredAndSortedRows.length} of {activeDataset.length}{" "}
                    {entityNounPlural.toLowerCase()} ({data.rangeLabel}) · Click any header to sort or check{" "}
                    <strong className="text-fg">Pin</strong> to compare in Trends &amp; Head-to-Head below
                  </p>
                </div>
              </div>
              <span className="rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-semibold tabular-nums text-fg-muted">
                Pinned for Charts &amp; H2H: {comparedItems.length}/4
              </span>
            </div>

            {filteredAndSortedRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-fg-muted">
                No {entityNounPlural.toLowerCase()} match your current filters.{" "}
                <button
                  type="button"
                  onClick={resetFilters}
                  className="font-semibold text-primary-light underline"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-surface-2 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle whitespace-nowrap">
                      <th className="w-8 px-2 py-2.5 text-center">Pin</th>
                      <th className="px-2 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSort("overall")}
                          className="inline-flex items-center gap-0.5 hover:text-fg"
                        >
                          Rank
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="min-w-[155px] px-2.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSort("cityName")}
                          className="inline-flex items-center gap-0.5 hover:text-fg"
                        >
                          {isPersonMode ? "Person & Pages" : "Page & Handler"}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compositeScore")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Score
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compliancePct")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          SLA
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("avgDailyWorkPct")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Work %
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("storiesCount")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Stories
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("reelsCount")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Reels
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("postsCount")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Posts
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("daysMissed")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Missed
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalViews")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Views
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("avgViewsPerReel")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Avg/Reel
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("followersGained")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Followers
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2.5 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalLikes")}
                          className="inline-flex items-center justify-end gap-0.5 hover:text-fg"
                        >
                          Likes/ER
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border bg-surface">
                    {filteredAndSortedRows.map((r) => {
                      const pinnedIdx = compareIds.indexOf(r.pageId);
                      const isPinned = pinnedIdx !== -1;
                      return (
                        <tr
                          key={r.pageId}
                          className={`transition-colors duration-150 hover:bg-surface-3 ${
                            isPinned ? "bg-primary-soft/20" : ""
                          }`}
                        >
                          <td className="px-2 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isPinned}
                              onChange={() => toggleComparePin(r.pageId)}
                              aria-label={`Compare ${r.cityName}`}
                              className="h-3.5 w-3.5 cursor-pointer rounded border-border-strong accent-primary"
                            />
                          </td>
                          <td className="px-2 py-2.5">
                            <RankPill rank={r.ranks.overall} />
                          </td>
                          <td className="px-2.5 py-2.5">
                            <div className="flex items-center gap-1.5">
                              {isPinned && (
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${SERIES_DOT_CLASSES[pinnedIdx % SERIES_DOT_CLASSES.length]}`}
                                />
                              )}
                              {isPersonMode ? (
                                <span className="font-semibold text-fg">
                                  {r.cityName}
                                </span>
                              ) : (
                                <Link
                                  href={`/pages/${r.pageId}`}
                                  className="font-semibold text-fg transition-colors hover:text-primary-light"
                                >
                                  {r.cityName}
                                </Link>
                              )}
                              {r.status !== "active" && (
                                <PageStatusChip status={r.status} />
                              )}
                            </div>
                            <div className="mt-0.5 max-w-[185px] truncate text-[10.5px] text-fg-muted">
                              {!isPersonMode && r.username ? `@${r.username} · ` : ""}
                              {r.ownerLabel}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <div className="font-bold text-primary-light">
                              {r.compositeScore}
                            </div>
                            <div className="ml-auto mt-1 h-1.5 w-11 overflow-hidden rounded-full bg-surface-3">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${Math.max(4, r.compositeScore)}%` }}
                              />
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <div
                              className={`font-semibold ${
                                r.compliancePct !== null && r.compliancePct >= 80
                                  ? "text-success"
                                  : r.compliancePct !== null && r.compliancePct >= 50
                                    ? "text-warning"
                                    : "text-danger"
                              }`}
                            >
                              {formatPct(r.compliancePct)}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                              {r.daysComplete}/{r.countableDays}d
                              {r.currentStreak > 0 && (
                                <span className="ml-1 inline-flex items-center text-warning">
                                  <Flame className="h-2.5 w-2.5" />
                                  {r.currentStreak}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatPct(r.avgDailyWorkPct)}
                            </div>
                            <div className="ml-auto mt-1 h-1 w-10 overflow-hidden rounded-full bg-surface-3">
                              <div
                                className="h-full rounded-full bg-info"
                                style={{
                                  width: `${Math.min(100, r.avgDailyWorkPct ?? 0)}%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatNumber(r.storiesCount)}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                              {r.storiesPct}%
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatNumber(r.reelsCount)}
                            </div>
                            <div className="text-[10px] text-fg-subtle">
                              {r.reelsPct}%
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-fg-muted">
                            {r.postsCount > 0 ? (
                              <span className="font-medium text-info">
                                {formatNumber(r.postsCount)}
                              </span>
                            ) : (
                              "0"
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            <span
                              className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                r.daysMissed === 0
                                  ? "bg-success-soft text-success"
                                  : "bg-danger-soft text-danger"
                              }`}
                            >
                              {r.daysMissed}
                            </span>
                          </td>
                          <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-fg">
                            {formatCompact(r.totalViews)}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-fg-muted">
                            {formatCompact(r.avgViewsPerReel)}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums">
                            {r.followersGained !== null ? (
                              <span
                                className={`font-semibold ${
                                  r.followersGained >= 0
                                    ? "text-success"
                                    : "text-danger"
                                }`}
                              >
                                {r.followersGained >= 0 ? "+" : ""}
                                {formatNumber(r.followersGained)}
                              </span>
                            ) : (
                              <span className="text-fg-subtle">—</span>
                            )}
                          </td>
                          <td className="px-2.5 py-2.5 text-right tabular-nums">
                            {r.totalLikes !== null ? (
                              <div>
                                <div className="font-medium text-fg">
                                  {formatCompact(r.totalLikes)}
                                </div>
                                {r.engagementRatePct !== null && (
                                  <div className="text-[10px] text-fg-subtle">
                                    {r.engagementRatePct}% ER
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-fg-subtle">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  <tfoot>
                    <tr className="border-t border-border-strong bg-surface-2 font-semibold text-fg">
                      <td className="px-2 py-2.5 text-center text-fg-subtle">
                        <CheckCircle2 className="mx-auto h-3.5 w-3.5 text-primary-light" />
                      </td>
                      <td className="px-2 py-2.5 text-[10.5px] uppercase tracking-wider text-fg-subtle">
                        Avg
                      </td>
                      <td className="px-2.5 py-2.5">
                        Fleet Avg ({data.fleetBenchmarks.totalPages}p · {data.fleetBenchmarks.totalHandlers}h)
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-primary-light">
                        {data.fleetBenchmarks.avgCompositeScore}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatPct(data.fleetBenchmarks.avgCompliancePct)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatPct(data.fleetBenchmarks.avgDailyWorkPct)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalStories)}
                        <span className="block text-[10px] font-normal text-fg-subtle">
                          {formatNumber(data.fleetBenchmarks.avgStories)}/pg
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalReels)}
                        <span className="block text-[10px] font-normal text-fg-subtle">
                          {formatNumber(data.fleetBenchmarks.avgReels)}/pg
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalPosts)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {data.fleetBenchmarks.avgMissedDays}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatCompact(data.fleetBenchmarks.totalViews)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {formatCompact(data.fleetBenchmarks.avgViewsPerReel)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {data.fleetBenchmarks.avgFollowersGained !== null
                          ? `${data.fleetBenchmarks.avgFollowersGained >= 0 ? "+" : ""}${formatNumber(data.fleetBenchmarks.avgFollowersGained)}`
                          : "—"}
                      </td>
                      <td className="px-2.5 py-2.5 text-right tabular-nums">
                        {formatCompact(data.fleetBenchmarks.avgLikes)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* 5. VISUAL SIDE-BY-SIDE TRENDS SUITE (2 Interactive Charts Side-by-Side) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Left Chart: Day-by-Day Momentum Trend (AreaChart) */}
            <div className="card-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[13.5px] font-semibold text-fg">
                    Visual Performance Trend
                  </h3>
                  <p className="text-[11px] text-fg-muted">
                    {range === "day"
                      ? `7-day daily trend ending ${activeDateVal}`
                      : `Day-by-day curve across ${data.rangeLabel}`}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  {(
                    [
                      { id: "workPct", label: "Work %" },
                      { id: "reels", label: "Reels" },
                      { id: "stories", label: "Stories" },
                      { id: "views", label: "Views" },
                    ] as const
                  ).map((tm) => (
                    <button
                      key={tm.id}
                      type="button"
                      onClick={() => setTrendMetric(tm.id)}
                      className={`inline-flex h-7 items-center rounded-md px-2 font-semibold whitespace-nowrap transition-all ${
                        trendMetric === tm.id ? "seg-item-active" : "seg-item"
                      }`}
                    >
                      {tm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-[250px] w-full">
                {trendChartData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                    No trend data available for this range.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={trendChartData}
                      margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                    >
                      <defs>
                        {comparedItems.map((p, idx) => (
                          <linearGradient
                            key={p.pageId}
                            id={`cmpGrad-${idx}`}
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
                          fill={`url(#cmpGrad-${idx})`}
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

            {/* Right Chart: Side-by-Side Performance Bar Comparison */}
            <div className="card-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[13.5px] font-semibold text-fg">
                    Side-by-Side {entityNoun} Breakdown
                  </h3>
                  <p className="text-[11px] text-fg-muted">
                    Direct visual comparison across {data.rangeLabel}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  {(
                    [
                      { id: "execution", label: "Target %" },
                      { id: "volume", label: "Volume" },
                      { id: "score", label: "Score & SLA" },
                    ] as const
                  ).map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => setBarMetric(bm.id)}
                      className={`inline-flex h-7 items-center rounded-md px-2 font-semibold whitespace-nowrap transition-all ${
                        barMetric === bm.id ? "seg-item-active" : "seg-item"
                      }`}
                    >
                      {bm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-[250px] w-full">
                {barChartRows.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                    No comparison data available.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={barChartRows}
                      margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                      barGap={6}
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
                        unit={barMetric === "volume" ? "" : "%"}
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
                      {barMetric === "execution" ? (
                        <>
                          <Bar
                            dataKey="Stories %"
                            fill="var(--primary)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                          <Bar
                            dataKey="Reels %"
                            fill="var(--info)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                          <Bar
                            dataKey="Work %"
                            fill="var(--success)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                        </>
                      ) : barMetric === "volume" ? (
                        <>
                          <Bar
                            dataKey="Stories"
                            fill="var(--primary)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                          <Bar
                            dataKey="Reels"
                            fill="var(--info)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                          <Bar
                            dataKey="Posts"
                            fill="var(--warning)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={36}
                          />
                        </>
                      ) : (
                        <>
                          <Bar
                            dataKey="Score"
                            fill="var(--primary)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={42}
                          />
                          <Bar
                            dataKey="Compliance"
                            fill="var(--success)"
                            radius={[5, 5, 0, 0]}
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

          {/* 6. HEAD-TO-HEAD SIDE-BY-SIDE COMPARATOR (Compare up to 4 Pages or People directly!) */}
          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-primary-light">
                  <GitCompareArrows className="h-3.5 w-3.5" />
                </span>
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-fg">
                    Head-to-Head {entityNoun} Comparator
                  </h2>
                  <p className="text-[11px] text-fg-muted">
                    Pick up to 4 {entityNounPlural.toLowerCase()} side-by-side — winning metrics highlight automatically in green
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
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
                {activeDataset.length >= 2 && (
                  <button
                    type="button"
                    onClick={() =>
                      setCompareIds(
                        activeDataset
                          .slice(0, Math.min(4, activeDataset.length))
                          .map((r) => r.pageId)
                      )
                    }
                    className="btn-secondary-dark inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                  >
                    <Crown className="h-3.5 w-3.5 text-warning" />
                    Top {Math.min(4, activeDataset.length)}
                  </button>
                )}
                {compareIds.length < Math.min(4, activeDataset.length) && (
                  <button
                    type="button"
                    onClick={addCompareSlot}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-primary-border bg-primary-soft px-2.5 text-xs font-semibold text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add {entityNoun}
                  </button>
                )}
              </div>
            </div>

            {/* Slot Selector Cards */}
            <div className="grid grid-cols-1 gap-3 border-b border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
              {comparedItems.map((p, idx) => {
                const wins = metricsWonByItem.get(p.pageId) ?? 0;
                return (
                  <div
                    key={p.pageId}
                    className={`glow-border glow-2 rounded-xl border border-border border-t-2 bg-surface-2 p-3 ${SERIES_BORDER_CLASSES[idx % SERIES_BORDER_CLASSES.length]}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${SERIES_DOT_CLASSES[idx % SERIES_DOT_CLASSES.length]}`}
                        />
                        <span className="text-[10.5px] font-bold uppercase tracking-wider text-fg-subtle">
                          {entityNoun} {idx + 1}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <RankPill rank={p.ranks.overall} />
                        {comparedItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeCompareSlot(idx)}
                            aria-label={`Remove ${p.cityName}`}
                            className="rounded p-0.5 text-fg-subtle transition-colors hover:bg-surface-3 hover:text-fg"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <select
                      value={p.pageId}
                      onChange={(e) => replaceCompareSlot(idx, e.target.value)}
                      aria-label={`Select ${entityNoun} ${idx + 1}`}
                      className="input-dark mt-2 w-full rounded-lg px-2.5 py-1.5 text-xs font-semibold text-fg"
                    >
                      {activeDataset.map((opt) => (
                        <option key={opt.pageId} value={opt.pageId}>
                          #{opt.ranks.overall} {opt.cityName}
                        </option>
                      ))}
                    </select>

                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-fg-muted">
                        {p.ownerLabel}
                      </span>
                      <span className="shrink-0 font-bold tabular-nums text-primary-light">
                        {p.compositeScore}/100
                      </span>
                    </div>

                    <div className="mt-2 flex items-center justify-between border-t border-border pt-2 text-[11px]">
                      {comparedItems.length >= 2 ? (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            wins > 0 ? "text-success" : "text-fg-muted"
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          Leads {wins} {wins === 1 ? "metric" : "metrics"}
                        </span>
                      ) : (
                        <span className="text-fg-muted">
                          {p.daysComplete}/{p.countableDays}d complete
                        </span>
                      )}
                      {!isPersonMode && (
                        <Link
                          href={`/pages/${p.pageId}`}
                          className="font-semibold text-primary-light hover:underline"
                        >
                          Report →
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}

              {activeDataset.length === 1 && (
                <div className="flex flex-col justify-between rounded-xl border border-dashed border-border-strong bg-surface-2/60 p-3.5 sm:col-span-1 lg:col-span-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-fg">
                      <Users className="h-4 w-4 text-primary-light" />
                      Ready for Full Team &amp; Multi-Page Comparison
                    </div>
                    <p className="text-xs leading-relaxed text-fg-muted">
                      Currently comparing <strong className="text-fg">{activeDataset[0].cityName}</strong> against your daily target &amp; fleet benchmark. Once you connect your other city pages &amp; handlers in{" "}
                      <Link
                        href="/settings"
                        className="font-semibold text-primary-light hover:underline"
                      >
                        Settings → Accounts
                      </Link>
                      , you can compare up to 4 people or pages side-by-side in one click.
                    </p>
                  </div>
                  <div className="mt-3">
                    <Link
                      href="/settings"
                      className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add More City Pages
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Side-by-Side Metric Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="min-w-[185px] px-4 py-2.5">Metric</th>
                    {comparedItems.map((p, idx) => (
                      <th key={p.pageId} className="min-w-[175px] px-3 py-2.5">
                        <div className="flex items-center gap-1.5 text-fg">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${SERIES_DOT_CLASSES[idx % SERIES_DOT_CLASSES.length]}`}
                          />
                          <span className="truncate">{p.cityName}</span>
                          <span className="text-[10px] font-bold text-primary-light">
                            #{p.ranks.overall}
                          </span>
                        </div>
                      </th>
                    ))}
                    {showFleetAvgCol && (
                      <th className="min-w-[125px] border-l border-border px-3 py-2.5 text-fg-muted">
                        Fleet Avg
                      </th>
                    )}
                    {showDeltaColumn && (
                      <th className="min-w-[125px] border-l border-border px-3 py-2.5 text-right text-fg-muted">
                        {comparedItems.length === 2
                          ? "Δ (#1 vs #2)"
                          : "Δ vs Fleet Avg"}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {h2hMetrics.map((m) => {
                    const rawVals = comparedItems.map((p) => m.getVal(p));
                    const numericVals = rawVals.filter(
                      (v): v is number => v !== null
                    );
                    const bestVal =
                      numericVals.length >= 2
                        ? m.lowerIsBetter
                          ? Math.min(...numericVals)
                          : Math.max(...numericVals)
                        : null;
                    const allTied =
                      bestVal !== null &&
                      numericVals.every((v) => v === bestVal);
                    const maxForBar = Math.max(
                      1,
                      ...numericVals.map((v) => Math.abs(v)),
                      m.fleetVal !== null ? Math.abs(m.fleetVal) : 0
                    );

                    let deltaVal: number | null = null;
                    if (comparedItems.length === 2) {
                      const v1 = rawVals[0];
                      const v2 = rawVals[1];
                      if (v1 !== null && v2 !== null) deltaVal = v1 - v2;
                    } else if (comparedItems.length === 1 && showFleetAvgCol) {
                      const v1 = rawVals[0];
                      if (v1 !== null && m.fleetVal !== null) {
                        deltaVal = v1 - m.fleetVal;
                      }
                    }

                    const deltaIsGood =
                      deltaVal !== null &&
                      deltaVal !== 0 &&
                      (m.lowerIsBetter ? deltaVal < 0 : deltaVal > 0);
                    const deltaIsBad =
                      deltaVal !== null &&
                      deltaVal !== 0 &&
                      (m.lowerIsBetter ? deltaVal > 0 : deltaVal < 0);

                    return (
                      <tr
                        key={m.key}
                        className="transition-colors duration-150 hover:bg-surface-3"
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-fg">{m.label}</div>
                          <div className="text-[10.5px] text-fg-subtle">
                            {m.sub}
                          </div>
                        </td>
                        {comparedItems.map((p, idx) => {
                          const v = rawVals[idx];
                          const isWinner =
                            !allTied && bestVal !== null && v === bestVal;
                          const barPct =
                            v !== null && v > 0
                              ? Math.min(
                                  100,
                                  Math.max(4, Math.round((v / maxForBar) * 100))
                                )
                              : 0;
                          return (
                            <td
                              key={p.pageId}
                              className={`px-3 py-2.5 align-middle ${
                                isWinner ? "bg-success-soft/40" : ""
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
                                      width: `${barPct}%`,
                                      backgroundColor: isWinner
                                        ? "var(--success)"
                                        : SERIES_COLORS[
                                            idx % SERIES_COLORS.length
                                          ],
                                    }}
                                  />
                                </div>
                              )}
                            </td>
                          );
                        })}
                        {showFleetAvgCol && (
                          <td className="border-l border-border px-3 py-2.5 font-medium tabular-nums text-fg-muted">
                            {m.fleetLabel}
                          </td>
                        )}
                        {showDeltaColumn && (
                          <td className="border-l border-border px-3 py-2.5 text-right tabular-nums">
                            <span
                              className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                                deltaIsGood
                                  ? "bg-success-soft text-success"
                                  : deltaIsBad
                                    ? "bg-danger-soft text-danger"
                                    : "text-fg-subtle"
                              }`}
                            >
                              {formatSignedDelta(deltaVal, m.unit)}
                            </span>
                          </td>
                        )}
                      </tr>
                    );
                  })}

                  {/* Today Live Execution Row */}
                  <tr className="transition-colors duration-150 hover:bg-surface-3">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-fg">
                        Today Live Execution
                      </div>
                      <div className="text-[10.5px] text-fg-subtle">
                        {data.todayKey} live status
                      </div>
                    </td>
                    {comparedItems.map((p) => (
                      <td key={p.pageId} className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <DailyStatusChip status={p.today.status} compact />
                          <span className="font-semibold tabular-nums text-fg">
                            {p.today.workPct}%
                          </span>
                        </div>
                        <div className="mt-1 text-[10.5px] tabular-nums text-fg-muted">
                          {p.today.stories}/{p.storyMin} Stories ·{" "}
                          {p.today.reels}/{p.reelMin} Reels
                        </div>
                      </td>
                    ))}
                    {showFleetAvgCol && (
                      <td className="border-l border-border px-3 py-2.5 text-fg-subtle">
                        Target: {data.defaultStoryMin}S · {data.defaultReelMin}R
                      </td>
                    )}
                    {showDeltaColumn && (
                      <td className="border-l border-border px-3 py-2.5 text-right text-fg-subtle">
                        —
                      </td>
                    )}
                  </tr>

                  {/* Top Reel Row */}
                  <tr className="transition-colors duration-150 hover:bg-surface-3">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-fg">
                        Top Performing Reel
                      </div>
                      <div className="text-[10.5px] text-fg-subtle">
                        Best upload in {data.rangeLabel}
                      </div>
                    </td>
                    {comparedItems.map((p) => (
                      <td key={p.pageId} className="px-3 py-2.5">
                        {p.topReel?.permalink ? (
                          <a
                            href={p.topReel.permalink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-2 px-2 py-1 text-[11px] font-medium text-fg transition-colors hover:border-primary-border hover:bg-primary-soft"
                          >
                            <Film className="h-3 w-3 text-primary-light" />
                            <span className="font-mono">
                              /
                              {(
                                extractReelShortCode(p.topReel.permalink) ||
                                "Reel"
                              ).slice(0, 6)}
                            </span>
                            {p.topReel.views !== null && (
                              <span className="text-fg-muted">
                                · {formatCompact(p.topReel.views)}
                              </span>
                            )}
                            <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                          </a>
                        ) : (
                          <span className="text-fg-subtle">None posted</span>
                        )}
                      </td>
                    ))}
                    {showFleetAvgCol && (
                      <td className="border-l border-border px-3 py-2.5 text-fg-subtle">
                        —
                      </td>
                    )}
                    {showDeltaColumn && (
                      <td className="border-l border-border px-3 py-2.5 text-right text-fg-subtle">
                        —
                      </td>
                    )}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
