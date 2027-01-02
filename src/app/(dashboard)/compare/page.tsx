"use client";

import {
  ArrowUpDown,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  ExternalLink,
  Eye,
  Film,
  Filter,
  Flame,
  Images,
  Layers,
  Search,
  Trophy,
  UserCheck,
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
import {
  ViralLeaderboardSection,
  type ViralContentItem,
} from "@/components/compare/ViralLeaderboardSection";
import { MetricCard } from "@/components/ui/MetricCard";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip, PageStatusChip } from "@/components/ui/StatusChip";
import {
  fetchJsonCached,
  getCachedJson,
} from "@/lib/cache/client-cache";
import type { DailyStatus, PageStatus } from "@/lib/db/types";
import { downloadCsv } from "@/lib/export/csv";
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
type TrendMetric = "views" | "workPct" | "reels" | "stories";
type BarMetric = "views" | "target" | "volume";
type PerfFilter = "all" | "strong" | "below80" | "missed";

type SortKey =
  | "overall"
  | "totalViews"
  | "compositeScore"
  | "compliancePct"
  | "avgDailyWorkPct"
  | "reelsCount"
  | "storiesCount"
  | "daysMissed"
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
  totalPublished?: number;
  totalViews: number | null;
  reelOnlyViews?: number | null;
  carouselViews?: number | null;
  singlePostViews?: number | null;
  feedPostViews?: number | null;
  avgViewsPerItem?: number | null;
  avgViewsPerReel: number | null;
  totalReach: number | null;
  totalLikes: number | null;
  totalComments: number | null;
  totalShares: number | null;
  totalSaved: number | null;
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
    totalReelViews?: number | null;
    totalCarouselViews?: number | null;
    totalSinglePostViews?: number | null;
  };
  rows: CompareRow[];
  handlerRows: CompareRow[];
  viralPeriod?: ViralContentItem[];
  viralOverall?: ViralContentItem[];
  allTimeTotalViews?: number;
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
  "var(--danger)",
  "var(--chart-secondary-solid)",
];

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "overall", label: "Overall Rank" },
  { value: "totalViews", label: "Total Views" },
  { value: "compositeScore", label: "Execution Score" },
  { value: "compliancePct", label: "Compliance %" },
  { value: "avgDailyWorkPct", label: "Daily Work %" },
  { value: "reelsCount", label: "Reels Published" },
  { value: "storiesCount", label: "Stories Shared" },
  { value: "daysMissed", label: "Fewest Missed Days" },
  { value: "cityName", label: "Name (A–Z)" },
];

const STATUS_OPTIONS: Array<{ value: PerfFilter; label: string }> = [
  { value: "all", label: "All Levels" },
  { value: "strong", label: "Strong (≥80%)" },
  { value: "below80", label: "Below 80%" },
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

  // Chart toggles
  const [barMetric, setBarMetric] = useState<BarMetric>("views");
  const [trendMetric, setTrendMetric] = useState<TrendMetric>("views");

  // Matrix-only filter & sort state (per-account filter strictly for the matrix!)
  const [matrixFilterOpen, setMatrixFilterOpen] = useState(false);
  const [matrixSearch, setMatrixSearch] = useState("");
  const [matrixAccountIds, setMatrixAccountIds] = useState<string[]>([]);
  const [matrixPerfFilter, setMatrixPerfFilter] = useState<PerfFilter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("overall");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  const matrixFilterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (
        matrixFilterRef.current &&
        !matrixFilterRef.current.contains(e.target as Node)
      ) {
        setMatrixFilterOpen(false);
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

  // Reset per-account matrix filter when switching between By Page and By Person
  useEffect(() => {
    setMatrixAccountIds([]);
    setMatrixSearch("");
  }, [entityMode]);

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

  // All-pages aggregate summary for KPI strip
  const fleetTotals = useMemo(() => {
    if (activeDataset.length === 0) {
      return {
        totalViews: null as number | null,
        avgViewsPerReel: null as number | null,
        totalReach: null as number | null,
        totalStories: 0,
        storiesTarget: 0,
        storiesPct: 0,
        totalReels: 0,
        reelsTarget: 0,
        reelsPct: 0,
        totalPosts: 0,
        avgCompliance: null as number | null,
        avgWorkPct: null as number | null,
        avgScore: 0,
        topPerformer: null as CompareRow | null,
      };
    }
    let viewsSum = 0;
    let hasViews = false;
    let reelViewsSum = 0;
    let carouselViewsSum = 0;
    let singlePostViewsSum = 0;
    let reachSum = 0;
    let hasReach = false;
    let totalStories = 0;
    let storiesTarget = 0;
    let totalReels = 0;
    let reelsTarget = 0;
    let totalPosts = 0;
    let compSum = 0;
    let compCount = 0;
    let workSum = 0;
    let workCount = 0;
    let scoreSum = 0;

    for (const r of activeDataset) {
      if (r.totalViews !== null) {
        viewsSum += r.totalViews;
        hasViews = true;
      }
      reelViewsSum += r.reelOnlyViews ?? 0;
      carouselViewsSum += r.carouselViews ?? 0;
      singlePostViewsSum += r.singlePostViews ?? 0;
      if (r.totalReach !== null) {
        reachSum += r.totalReach;
        hasReach = true;
      }
      totalStories += r.storiesCount;
      storiesTarget += r.storiesTarget;
      totalReels += r.reelsCount;
      reelsTarget += r.reelsTarget;
      totalPosts += r.postsCount;
      if (r.compliancePct !== null) {
        compSum += r.compliancePct;
        compCount++;
      }
      if (r.avgDailyWorkPct !== null) {
        workSum += r.avgDailyWorkPct;
        workCount++;
      }
      scoreSum += r.compositeScore;
    }

    const totalPublished = totalReels + totalPosts;
    const avgViewsPerItem =
      hasViews && totalPublished > 0
        ? Math.round(viewsSum / totalPublished)
        : null;
    const avgViewsPerReel =
      hasViews && totalReels > 0
        ? Math.round((reelViewsSum || viewsSum) / totalReels)
        : null;

    return {
      totalViews: hasViews ? viewsSum : null,
      reelViews: reelViewsSum,
      carouselViews: carouselViewsSum,
      singlePostViews: singlePostViewsSum,
      avgViewsPerItem,
      avgViewsPerReel,
      totalReach: hasReach ? reachSum : null,
      totalStories,
      storiesTarget,
      storiesPct:
        storiesTarget > 0 ? Math.round((totalStories / storiesTarget) * 100) : 0,
      totalReels,
      reelsTarget,
      reelsPct:
        reelsTarget > 0 ? Math.round((totalReels / reelsTarget) * 100) : 0,
      totalPosts,
      avgCompliance:
        compCount > 0 ? Math.round((compSum / compCount) * 10) / 10 : null,
      avgWorkPct: workCount > 0 ? Math.round(workSum / workCount) : null,
      avgScore: Math.round(scoreSum / activeDataset.length),
      topPerformer: activeDataset[0] ?? null,
    };
  }, [activeDataset]);

  // All-pages Bar Chart comparison data (compares ALL pages/people across the fleet — all formats!)
  const barData = useMemo(() => {
    return activeDataset.map((r) => ({
      name: r.cityName.length > 16 ? `${r.cityName.slice(0, 15)}…` : r.cityName,
      fullName: r.cityName,
      "Reels Views": r.reelOnlyViews ?? r.totalViews ?? 0,
      "Carousel Views": r.carouselViews ?? 0,
      "Photo Post Views": r.singlePostViews ?? 0,
      "Total Views": r.totalViews ?? 0,
      "Stories %": Math.min(100, r.storiesPct),
      "Reels %": Math.min(100, r.reelsPct),
      "Work %": r.avgDailyWorkPct ?? r.today.workPct,
      Stories: r.storiesCount,
      Reels: r.reelsCount,
      Posts: r.postsCount,
    }));
  }, [activeDataset]);

  // Daily Progression Trend chart (top 6 pages/people across the fleet)
  const trendSeriesEntities = useMemo(
    () => activeDataset.slice(0, 6),
    [activeDataset]
  );

  const trendData = useMemo(() => {
    if (!data || trendSeriesEntities.length === 0) return [];
    return data.chartDateKeys.map((dk, idx) => {
      const pt: Record<string, string | number> = {
        date: dk,
        label: dk.slice(5),
      };
      for (const p of trendSeriesEntities) {
        const d = p.dailySeries[idx];
        pt[p.pageId] =
          trendMetric === "views"
            ? (d?.views ?? 0)
            : trendMetric === "workPct"
              ? (d?.workPct ?? 0)
              : trendMetric === "reels"
                ? (d?.reels ?? 0)
                : (d?.stories ?? 0);
      }
      return pt;
    });
  }, [data, trendSeriesEntities, trendMetric]);

  // Matrix account dropdown search candidates
  const matrixPickerCandidates = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    if (!q) return activeDataset;
    return activeDataset.filter(
      (r) =>
        r.cityName.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q) ||
        r.ownerLabel.toLowerCase().includes(q)
    );
  }, [activeDataset, matrixSearch]);

  // Matrix-only filtered & sorted rows
  const matrixRows = useMemo(() => {
    const filtered = activeDataset.filter((r) => {
      if (
        matrixAccountIds.length > 0 &&
        !matrixAccountIds.includes(r.pageId)
      ) {
        return false;
      }
      if (matrixPerfFilter === "strong" && (r.compliancePct ?? -1) < 80) {
        return false;
      }
      if (
        matrixPerfFilter === "below80" &&
        (r.compliancePct === null || r.compliancePct >= 80)
      ) {
        return false;
      }
      if (matrixPerfFilter === "missed" && r.daysMissed === 0) {
        return false;
      }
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
      if (va === null && vb === null) {
        return a.cityName.localeCompare(b.cityName);
      }
      if (va === null) return 1;
      if (vb === null) return -1;
      if (va !== vb) return (va - vb) * dir;
      return a.ranks.overall - b.ranks.overall;
    });
  }, [activeDataset, matrixAccountIds, matrixPerfFilter, sortBy, sortDir]);

  const handleExportCsv = () => {
    if (!data) return;
    const isPerson = entityMode === "person";
    const headers = [
      "Rank",
      isPerson ? "Person" : "City Page",
      isPerson ? "Pages Managed" : "Handler",
      "Score",
      "Compliance %",
      "Execution %",
      "Stories",
      "Stories Target",
      "Reels",
      "Reels Target",
      "Carousels & Posts",
      "Missed Days",
      "Total Views (All Formats)",
      "Avg Views / Item",
      "Reach",
      "Followers Delta",
    ];
    const lines = matrixRows.map((r) => [
      r.ranks.overall,
      r.cityName,
      r.ownerLabel,
      r.compositeScore,
      r.compliancePct !== null ? `${r.compliancePct}%` : "",
      r.avgDailyWorkPct !== null ? `${r.avgDailyWorkPct}%` : "",
      r.storiesCount,
      r.storiesTarget,
      r.reelsCount,
      r.reelsTarget,
      r.postsCount,
      r.daysMissed,
      r.totalViews ?? "",
      r.avgViewsPerReel ?? "",
      r.totalReach ?? "",
      r.followersGained ?? "",
    ]);
    const totStories = matrixRows.reduce((s, r) => s + r.storiesCount, 0);
    const totStoriesTarget = matrixRows.reduce((s, r) => s + r.storiesTarget, 0);
    const totReels = matrixRows.reduce((s, r) => s + r.reelsCount, 0);
    const totReelsTarget = matrixRows.reduce((s, r) => s + r.reelsTarget, 0);
    const totPosts = matrixRows.reduce((s, r) => s + r.postsCount, 0);
    const totViews = matrixRows.reduce((s, r) => s + (r.totalViews ?? 0), 0);
    const totReach = matrixRows.reduce((s, r) => s + (r.totalReach ?? 0), 0);
    const totPublished = totReels + totPosts;
    const avgScore =
      matrixRows.length > 0
        ? Math.round(
            matrixRows.reduce((s, r) => s + r.compositeScore, 0) /
              matrixRows.length
          )
        : 0;
    const validComp = matrixRows.filter((r) => r.compliancePct !== null);
    const avgComp =
      validComp.length > 0
        ? Math.round(
            (validComp.reduce((s, r) => s + (r.compliancePct ?? 0), 0) /
              validComp.length) *
              10
          ) / 10
        : null;
    const validWork = matrixRows.filter((r) => r.avgDailyWorkPct !== null);
    const avgWork =
      validWork.length > 0
        ? Math.round(
            validWork.reduce((s, r) => s + (r.avgDailyWorkPct ?? 0), 0) /
              validWork.length
          )
        : null;

    const summaryRow = [
      "—",
      `Fleet Total (${matrixRows.length} ${isPerson ? "people" : "pages"})`,
      "",
      avgScore,
      avgComp !== null ? `${avgComp}%` : "",
      avgWork !== null ? `${avgWork}%` : "",
      totStories,
      totStoriesTarget,
      totReels,
      totReelsTarget,
      totPosts,
      matrixRows.reduce((s, r) => s + r.daysMissed, 0),
      totViews || "",
      totPublished > 0 && totViews > 0 ? Math.round(totViews / totPublished) : "",
      totReach || "",
      matrixRows.reduce((s, r) => s + (r.followersGained ?? 0), 0),
    ];
    downloadCsv({
      filename: `clubx-analytics-matrix-${entityMode}-${data.startDateKey}.csv`,
      headers,
      rows: lines,
      summaryRow,
      toastMessage: `Exported Compare Matrix CSV (${data.rangeLabel})`,
    });
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const isPersonMode = entityMode === "person";
  const entityPlural = isPersonMode ? "People" : "Pages";
  const activeDateVal = selectedDate || data.selectedDateKey || data.todayKey;
  const hasMatrixFilter =
    matrixAccountIds.length > 0 || matrixPerfFilter !== "all";
  const matrixFilterCount =
    matrixAccountIds.length + (matrixPerfFilter !== "all" ? 1 : 0);

  const years = Array.from(
    new Set([
      ...(data.availableYears ?? []),
      now.getFullYear() - 1,
      now.getFullYear(),
      now.getFullYear() + 1,
    ])
  ).sort((a, b) => b - a);

  const barViewsAllZero =
    barMetric === "views" &&
    barData.every(
      (d) =>
        d["Total Views"] === 0 &&
        d["Reels Views"] === 0 &&
        d["Carousel Views"] === 0 &&
        d["Photo Post Views"] === 0
    );

  return (
    <div className="space-y-4">
      {/* 1. Clean 64px Top Header */}
      <PageHeaderBar
        title="Compare All Pages"
        badges={
          <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-fg-muted">
            {data.rangeLabel}
          </span>
        }
        subtitle={`All-${isPersonMode ? "team" : "pages"} analytics, live views, execution rankings & graphs on ${basis === "day" ? "daily" : "monthly"} basis`}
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

      {/* 2. Clean Single-Row Basis & Entity Control Bar */}
      <div className="card-panel px-3.5 py-2.5">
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
              All Pages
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

          {/* CENTER: Today / Daily vs Monthly + Stepper */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setBasis("day");
                  if (data.todayKey) setSelectedDate(data.todayKey);
                }}
                className={`inline-flex h-7 items-center rounded-md px-3 font-semibold transition-all ${
                  basis === "day" ? "seg-item-active" : "seg-item"
                }`}
              >
                Today / Daily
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

          {/* RIGHT: Ranking Sort Selector */}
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
            aria-label="Sort execution ranking"
            className="input-dark rounded-lg px-2.5 py-2 text-xs font-semibold leading-tight"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Sort: {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {activeDataset.length === 0 ? (
        <EmptyState
          title="No Instagram pages connected yet"
          description="Connect your city pages in Settings → Accounts to compare all pages, live views, trends, and execution rankings."
        />
      ) : (
        <>
          {/* 3. ALL-PAGES ANALYTICS SUMMARY KPI STRIP (5 Clean Cards) */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <MetricCard
              label={basis === "day" ? "Daily Views (All)" : "Total Views (All)"}
              value={formatCompact(fleetTotals.totalViews)}
              badge={data.rangeLabel}
              subtext={
                fleetTotals.totalViews !== null
                  ? `Reels ${formatCompact(fleetTotals.reelViews)} · Car. ${formatCompact(fleetTotals.carouselViews)} · Posts ${formatCompact(fleetTotals.singlePostViews)}`
                  : "No views recorded in period"
              }
              tone="accent"
              icon={<Eye className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Stories Shared"
              value={`${formatNumber(fleetTotals.totalStories)}/${formatNumber(fleetTotals.storiesTarget)}`}
              badge={`${fleetTotals.storiesPct}%`}
              subtext={`Across ${activeDataset.length} ${activeDataset.length === 1 ? (isPersonMode ? "person" : "page") : entityPlural.toLowerCase()}`}
              tone={
                fleetTotals.storiesPct >= 80
                  ? "success"
                  : fleetTotals.storiesPct >= 40
                    ? "warning"
                    : "danger"
              }
              icon={<Images className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Reels & Posts"
              value={`${formatNumber(fleetTotals.totalReels)}/${formatNumber(fleetTotals.reelsTarget)}`}
              badge={`${fleetTotals.reelsPct}%`}
              subtext={
                fleetTotals.totalPosts > 0
                  ? `+${formatNumber(fleetTotals.totalPosts)} feed posts / carousels`
                  : `Target ${data.defaultReelMin} reels/day per page`
              }
              tone={
                fleetTotals.reelsPct >= 80
                  ? "success"
                  : fleetTotals.reelsPct >= 40
                    ? "warning"
                    : "danger"
              }
              icon={<Film className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Fleet Compliance"
              value={formatPct(fleetTotals.avgCompliance)}
              badge={`Score ${fleetTotals.avgScore}/100`}
              subtext={`Avg work ${formatPct(fleetTotals.avgWorkPct)} · ${data.fleetBenchmarks.avgMissedDays} missed avg`}
              tone={
                (fleetTotals.avgCompliance ?? 0) >= 80
                  ? "success"
                  : (fleetTotals.avgCompliance ?? 0) >= 50
                    ? "warning"
                    : "danger"
              }
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label={isPersonMode ? "Top Performer" : "Top Ranked"}
              value={fleetTotals.topPerformer?.cityName ?? "—"}
              badge={
                fleetTotals.topPerformer
                  ? `#1`
                  : undefined
              }
              subtext={
                fleetTotals.topPerformer
                  ? `Score ${fleetTotals.topPerformer.compositeScore}/100 · ${formatCompact(fleetTotals.topPerformer.totalViews)} views · ${fleetTotals.topPerformer.reelsCount}r`
                  : "No data"
              }
              tone="accent"
              icon={<Trophy className="h-3.5 w-3.5" />}
            />
          </div>

          {/* 4. ALL-PAGES ANALYTICS GRAPHS (2-Column Grid) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Left Graph: All Pages Views, Target % & Volume Comparison */}
            <div className="card-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-fg">
                    All-{isPersonMode ? "Team" : "Pages"} Analytics Comparison
                  </h2>
                  <p className="text-[11.5px] text-fg-muted">
                    Comparing all {activeDataset.length}{" "}
                    {activeDataset.length === 1
                      ? isPersonMode
                        ? "person"
                        : "page"
                      : entityPlural.toLowerCase()}{" "}
                    across {data.rangeLabel}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  {(
                    [
                      { id: "views", label: "Views" },
                      { id: "target", label: "Target %" },
                      { id: "volume", label: "Volume" },
                    ] as const
                  ).map((bm) => (
                    <button
                      key={bm.id}
                      type="button"
                      onClick={() => setBarMetric(bm.id)}
                      className={`inline-flex h-7 items-center rounded-md px-2.5 font-semibold transition-all ${
                        barMetric === bm.id ? "seg-item-active" : "seg-item"
                      }`}
                    >
                      {bm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="w-full" style={{ height: 250 }}>
                {barData.length === 0 || barViewsAllZero ? (
                  <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-xs text-fg-muted">
                    <span>
                      {barViewsAllZero
                        ? `No reel views recorded for ${data.rangeLabel} yet.`
                        : "No comparison data available."}
                    </span>
                    {barViewsAllZero && (
                      <button
                        type="button"
                        onClick={() => setBarMetric("target")}
                        className="mt-1 text-[11.5px] font-semibold text-primary-light hover:underline"
                      >
                        Switch to Target % view →
                      </button>
                    )}
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart
                      data={barData}
                      margin={{ top: 8, right: 10, left: -12, bottom: 2 }}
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
                        tickFormatter={(v) =>
                          barMetric === "target"
                            ? `${v}%`
                            : formatCompact(Number(v))
                        }
                        axisLine={false}
                        tickLine={false}
                        width={46}
                      />
                      <Tooltip
                        formatter={(v, name) => [
                          barMetric === "target"
                            ? `${v}%`
                            : formatNumber(Number(v)),
                          String(name),
                        ]}
                        contentStyle={{
                          backgroundColor: "var(--surface-3)",
                          border: "1px solid var(--border-strong)",
                          borderRadius: "10px",
                          color: "var(--text)",
                          fontSize: "12px",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "11.5px" }} />
                      {barMetric === "views" ? (
                        <>
                          <Bar
                            dataKey="Reels Views"
                            stackId="allViews"
                            fill="var(--chart-reels)"
                            radius={[0, 0, 0, 0]}
                            maxBarSize={44}
                          />
                          <Bar
                            dataKey="Carousel Views"
                            stackId="allViews"
                            fill="var(--chart-carousels)"
                            radius={[0, 0, 0, 0]}
                            maxBarSize={44}
                          />
                          <Bar
                            dataKey="Photo Post Views"
                            stackId="allViews"
                            fill="var(--chart-posts)"
                            radius={[5, 5, 0, 0]}
                            maxBarSize={44}
                          />
                        </>
                      ) : barMetric === "target" ? (
                        <>
                          <Bar
                            dataKey="Stories %"
                            fill="var(--chart-reels)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                          <Bar
                            dataKey="Reels %"
                            fill="var(--chart-carousels)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                          <Bar
                            dataKey="Work %"
                            fill="var(--success)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                        </>
                      ) : (
                        <>
                          <Bar
                            dataKey="Stories"
                            fill="var(--primary)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                          <Bar
                            dataKey="Reels"
                            fill="var(--info)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                          <Bar
                            dataKey="Posts"
                            fill="var(--warning)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={40}
                          />
                        </>
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Right Graph: Daily Progression Trend across Pages */}
            <div className="card-surface p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-fg">
                    Daily Trend
                  </h2>
                  <p className="text-[11.5px] text-fg-muted">
                    {basis === "day"
                      ? `7-day trend ending ${activeDateVal}`
                      : `Daily progression · ${data.rangeLabel}`}
                  </p>
                </div>
                <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-[11px]">
                  {(
                    [
                      { id: "views", label: "Views" },
                      { id: "workPct", label: "Work %" },
                      { id: "reels", label: "Reels" },
                      { id: "stories", label: "Stories" },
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

              <div className="w-full" style={{ height: 250 }}>
                {trendData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                    No trend data available for this period.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={250}>
                    <AreaChart
                      data={trendData}
                      margin={{ top: 8, right: 10, left: -12, bottom: 2 }}
                    >
                      <defs>
                        {trendSeriesEntities.map((p, idx) => (
                          <linearGradient
                            key={p.pageId}
                            id={`allTrendFill-${idx}`}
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
                      {trendSeriesEntities.map((p, idx) => (
                        <Area
                          key={p.pageId}
                          type="monotone"
                          dataKey={p.pageId}
                          name={p.cityName}
                          stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                          fill={`url(#allTrendFill-${idx})`}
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
          </div>

          {/* 4B. TOP VIRAL CONTENT — SELECTED PERIOD (THIS MONTH / DAY) */}
          <ViralLeaderboardSection
            title={`Top Viral Content — ${data.rangeLabel}`}
            subtitle="Highest-performing Reels, Carousels & Photo Posts published in this period with full Views, Reach, Likes, Comments, Shares & Saves"
            badgeText={basis === "day" ? "Daily Viral" : "Monthly Viral"}
            variant="month"
            items={data.viralPeriod ?? []}
            timezone={data.timezone}
            totalFleetViews={fleetTotals.totalViews}
          />

          {/* 4C. TOP VIRAL CONTENT — OVERALL (ALL-TIME ACROSS ALL SYNCED HISTORY) */}
          <ViralLeaderboardSection
            title="Top Viral Content — Overall (All-Time)"
            subtitle="All-time top viral Reels, Carousels & Photo Posts across every connected city page from Day 1 to today"
            badgeText="All-Time Hall of Fame"
            variant="overall"
            items={data.viralOverall ?? []}
            timezone={data.timezone}
            totalFleetViews={data.allTimeTotalViews ?? null}
          />

          {/* 5. COMPLETE FLEET EXECUTION RANKING MATRIX (WITH DEDICATED PER-ACCOUNT MATRIX FILTER) */}
          <div className="card-surface overflow-visible">
            <div className="glow-edge-b flex flex-wrap items-center justify-between gap-3 rounded-t-[13px] border-b border-border bg-surface-2 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <Layers className="h-4 w-4 text-primary-light" />
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold text-fg">
                    Complete {isPersonMode ? "Team" : "Fleet"} Execution Matrix
                  </h2>
                  <p className="text-[11.5px] text-fg-muted">
                    Showing {matrixRows.length} of {activeDataset.length}{" "}
                    {entityPlural.toLowerCase()} &middot; Full analytics, views &amp; execution rank for {data.rangeLabel}
                  </p>
                </div>
              </div>

              {/* Matrix-Only Per-Account & Status Filter */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative" ref={matrixFilterRef}>
                  <button
                    type="button"
                    onClick={() => setMatrixFilterOpen((o) => !o)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-all ${
                      hasMatrixFilter
                        ? "border border-primary-border bg-primary-soft text-primary-light hover:bg-surface-3"
                        : "btn-secondary-dark text-fg"
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    <span>
                      {matrixAccountIds.length === 1
                        ? activeDataset.find((r) => r.pageId === matrixAccountIds[0])
                            ?.cityName ?? "1 Account"
                        : matrixAccountIds.length > 1
                          ? `${matrixAccountIds.length} Accounts`
                          : "Filter Matrix"}
                    </span>
                    {matrixFilterCount > 0 && (
                      <span className="rounded bg-primary px-1.5 py-0.2 text-[10px] font-bold tabular-nums text-on-accent">
                        {matrixFilterCount}
                      </span>
                    )}
                    <ChevronDown
                      className={`h-3.5 w-3.5 opacity-60 transition-transform ${
                        matrixFilterOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {matrixFilterOpen && (
                    <div className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl p-3 space-y-3">
                      {/* Per-Account Vertical Checklist */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                            Per-Account Matrix ({activeDataset.length})
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setMatrixAccountIds(
                                  matrixPickerCandidates.map((r) => r.pageId)
                                )
                              }
                              className="font-semibold text-primary-light hover:underline"
                            >
                              All
                            </button>
                            <button
                              type="button"
                              onClick={() => setMatrixAccountIds([])}
                              className="text-fg-muted hover:text-fg"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        {activeDataset.length > 5 && (
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-fg-subtle" />
                            <input
                              type="text"
                              value={matrixSearch}
                              onChange={(e) => setMatrixSearch(e.target.value)}
                              placeholder={`Find ${isPersonMode ? "person" : "account"}...`}
                              className="input-dark w-full rounded-md py-1 pl-7 pr-2 text-xs"
                            />
                          </div>
                        )}

                        <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
                          {matrixPickerCandidates.map((r) => {
                            const checked = matrixAccountIds.includes(r.pageId);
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
                                      setMatrixAccountIds((prev) =>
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
                                <span className="shrink-0 text-[10.5px] font-semibold tabular-nums text-fg-subtle">
                                  {formatCompact(r.totalViews)} views
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* Performance Status Filter */}
                      <div className="border-t border-border pt-2.5 space-y-1.5">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                          Performance Level
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {STATUS_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => setMatrixPerfFilter(opt.value)}
                              className={`flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                                matrixPerfFilter === opt.value
                                  ? "chip-filter-active"
                                  : "chip-filter"
                              }`}
                            >
                              <span className="truncate">{opt.label}</span>
                              {matrixPerfFilter === opt.value && (
                                <Check className="h-3 w-3 shrink-0" />
                              )}
                            </button>
                          ))}
                        </div>
                      </div>

                      {hasMatrixFilter && (
                        <div className="border-t border-border pt-2 flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setMatrixAccountIds([]);
                              setMatrixPerfFilter("all");
                              setMatrixSearch("");
                              setMatrixFilterOpen(false);
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-primary-light hover:bg-primary-soft"
                          >
                            <X className="h-3 w-3" /> Reset matrix filter
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {hasMatrixFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setMatrixAccountIds([]);
                      setMatrixPerfFilter("all");
                      setMatrixSearch("");
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-primary-light transition-colors hover:bg-primary-soft hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" /> Reset
                  </button>
                )}
              </div>
            </div>

            {/* Active Matrix Filter Chips Strip */}
            {hasMatrixFilter && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface px-5 py-2">
                <span className="text-[11px] font-medium text-fg-muted">
                  Matrix filter:
                </span>
                {matrixPerfFilter !== "all" && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light">
                    {STATUS_OPTIONS.find((s) => s.value === matrixPerfFilter)?.label}
                    <button
                      type="button"
                      onClick={() => setMatrixPerfFilter("all")}
                      className="hover:text-fg"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {matrixAccountIds.map((pid) => {
                  const row = activeDataset.find((r) => r.pageId === pid);
                  if (!row) return null;
                  return (
                    <span
                      key={pid}
                      className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light"
                    >
                      {row.cityName}
                      <button
                        type="button"
                        onClick={() =>
                          setMatrixAccountIds((prev) =>
                            prev.filter((id) => id !== pid)
                          )
                        }
                        className="hover:text-fg"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {matrixRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-fg-muted">
                No {entityPlural.toLowerCase()} match your active matrix filter.{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMatrixAccountIds([]);
                    setMatrixPerfFilter("all");
                  }}
                  className="font-semibold text-primary-light hover:underline"
                >
                  Clear filter
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-b-[13px]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle whitespace-nowrap">
                      <th className="w-16 px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("overall")}
                          className="inline-flex items-center gap-1 hover:text-fg"
                        >
                          Rank
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="min-w-[190px] px-3 py-3">
                        <button
                          type="button"
                          onClick={() => toggleSort("cityName")}
                          className="inline-flex items-center gap-1 hover:text-fg"
                        >
                          {isPersonMode ? "Person & Pages" : "Page & Handler"}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compositeScore")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Score
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("compliancePct")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Compliance &amp; Missed
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("storiesCount")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Stories
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("reelsCount")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Reels &amp; Posts
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalViews")}
                          className="inline-flex items-center justify-end gap-1 hover:text-fg"
                        >
                          Views &amp; Reach
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-4 py-3 text-right">
                        Top Reel &amp; Today
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-border bg-surface">
                    {matrixRows.map((r) => {
                      const postsSummary = formatPostsCarouselsSummary(
                        r.carouselsCount,
                        r.singlePostsCount
                      );
                      return (
                        <tr
                          key={r.pageId}
                          className="transition-colors duration-150 hover:bg-surface-3"
                        >
                          <td className="px-4 py-3.5">
                            <RankBadge rank={r.ranks.overall} />
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex items-center gap-1.5">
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
                            <div className="mt-0.5 max-w-[240px] truncate text-[11px] text-fg-muted">
                              {!isPersonMode && r.username ? `@${r.username} · ` : ""}
                              {r.ownerLabel}
                            </div>
                          </td>
                          <td className="px-3.5 py-3.5 text-right tabular-nums">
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
                          <td className="px-3.5 py-3.5 text-right tabular-nums">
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
                          <td className="px-3.5 py-3.5 text-right tabular-nums">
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
                          <td className="px-3.5 py-3.5 text-right tabular-nums">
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
                          <td className="px-3.5 py-3.5 text-right tabular-nums">
                            <div className="font-semibold text-fg">
                              {formatCompact(r.totalViews)}
                              {r.avgViewsPerReel !== null && (
                                <span className="ml-1 text-[10.5px] font-normal text-fg-subtle">
                                  ({formatCompact(r.avgViewsPerReel)}/reel)
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center justify-end gap-1.5 text-[10.5px] text-fg-muted">
                              {r.totalReach !== null && (
                                <span>{formatCompact(r.totalReach)} reach</span>
                              )}
                              {r.followersGained !== null && (
                                <span
                                  className={`font-semibold ${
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
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="flex flex-col items-end gap-1">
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
                                  {r.topReel.views !== null && (
                                    <span className="font-semibold tabular-nums text-fg">
                                      {formatCompact(r.topReel.views)}
                                    </span>
                                  )}
                                  <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                                </a>
                              ) : (
                                <span className="text-[10.5px] text-fg-subtle">
                                  No reel in period
                                </span>
                              )}
                              <div className="flex items-center gap-1.5 text-[10.5px] text-fg-muted tabular-nums">
                                <DailyStatusChip status={r.today.status} compact />
                                <span>
                                  {r.today.stories}s · {r.today.reels}r
                                </span>
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>

                  <tfoot>
                    <tr className="border-t border-border-strong bg-surface-2 font-semibold text-fg">
                      <td className="px-4 py-3 text-[10.5px] uppercase tracking-wider text-fg-subtle">
                        Total
                      </td>
                      <td className="px-3 py-3">
                        Fleet Benchmark ({data.fleetBenchmarks.totalPages}{" "}
                        {data.fleetBenchmarks.totalPages === 1 ? "page" : "pages"} ·{" "}
                        {data.fleetBenchmarks.totalHandlers}{" "}
                        {data.fleetBenchmarks.totalHandlers === 1 ? "person" : "people"})
                      </td>
                      <td className="px-3.5 py-3 text-right tabular-nums text-primary-light">
                        {data.fleetBenchmarks.avgCompositeScore}/100
                      </td>
                      <td className="px-3.5 py-3 text-right tabular-nums">
                        {formatPct(data.fleetBenchmarks.avgCompliancePct)} ·{" "}
                        <span className="text-fg-muted">
                          {data.fleetBenchmarks.avgMissedDays} missed avg
                        </span>
                      </td>
                      <td className="px-3.5 py-3 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalStories)} total
                      </td>
                      <td className="px-3.5 py-3 text-right tabular-nums">
                        {formatNumber(data.fleetBenchmarks.totalReels)} total
                      </td>
                      <td className="px-3.5 py-3 text-right tabular-nums">
                        {formatCompact(data.fleetBenchmarks.totalViews)}
                        {fleetTotals.totalReach !== null && (
                          <span className="ml-1 text-[10.5px] font-normal text-fg-muted">
                            · {formatCompact(fleetTotals.totalReach)} reach
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-[11px] font-normal text-fg-muted">
                        {data.rangeLabel}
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
