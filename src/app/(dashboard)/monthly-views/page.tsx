"use client";

import {
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileBarChart2,
  FileDown,
  Film,
  Filter,
  Lock,
  Radio,
  Search,
  TrendingUp,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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
import { copyTextToClipboard } from "@/lib/export/clipboard";
import { downloadCsv } from "@/lib/export/csv";
import { buildMonthlyFleetReport } from "@/lib/format-report";
import {
  exportCityExecutivePdf,
  exportMonthlyFleetPdf,
} from "@/lib/pdf/executive-pdf";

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
  totalPublished?: number;
  totalViews: number | null;
  reelOnlyViews?: number | null;
  carouselViews?: number | null;
  singlePostViews?: number | null;
  feedPostViews?: number | null;
  lockedMonthEndViews?: number | null;
  lateViewsSinceClose?: number | null;
  viewsGained: number | null;
  avgViewsPerItem?: number | null;
  avgViewsPerReel: number | null;
  avgViewsPerCarousel?: number | null;
  avgViewsPerSinglePost?: number | null;
  followersStart: number | null;
  followersEnd: number | null;
  followersGained: number | null;
  followerGrowthPct: number | null;
  storiesShared: number;
  avgStoriesPerDay: number | null;
  daysComplete: number;
  daysPartial?: number;
  countableDays: number;
  daysMissed: number;
  daysIncomplete: number;
  completionPct: number | null;
  workRatePct?: number | null;
  reelsSlaPct?: number | null;
  workDone?: number;
  workTarget?: number;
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
    carouselsUploaded?: number;
    singlePostsUploaded?: number;
    feedPostsUploaded?: number;
    totalPublished?: number;
    totalViews: number | null;
    reelOnlyViews?: number | null;
    carouselViews?: number | null;
    singlePostViews?: number | null;
    feedPostViews?: number | null;
    viewsGained: number | null;
    avgViewsPerItem?: number | null;
    avgViewsPerReel: number | null;
    avgViewsPerCarousel?: number | null;
    avgViewsPerSinglePost?: number | null;
    totalFollowersCurrent?: number | null;
    followersGained: number | null;
    followerGrowthPct: number | null;
    storiesShared: number;
    fleetCompletionPct: number | null;
    fleetWorkRatePct?: number | null;
    tierCounts: Record<PageClassification, number>;
  };
  rows: MonthlyRow[];
}

type SortKey =
  | "cityName"
  | "totalPublished"
  | "reelOnlyViews"
  | "feedPostViews"
  | "totalViews"
  | "avgViewsPerItem"
  | "followersEnd"
  | "workRatePct";

type GroupMode = "flat" | "tier" | "owner";
type RightChartMode = "format" | "followers";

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
  { label: string; short: string; badge: string; border: string }
> = {
  top: {
    label: "Top Performers",
    short: "Top",
    badge: "bg-success-soft text-success border-success-border glow-chip-success",
    border: "border-l-success",
  },
  strong: {
    label: "Strong & Steady",
    short: "Strong",
    badge: "bg-primary-soft text-primary-light border-primary-border",
    border: "border-l-primary",
  },
  growing: {
    label: "Growing",
    short: "Growing",
    badge: "bg-warning-soft text-warning border-warning-border glow-chip-warning",
    border: "border-l-warning",
  },
  watchlist: {
    label: "Watchlist",
    short: "Watchlist",
    badge: "bg-danger-soft text-danger border-danger-border glow-chip-danger",
    border: "border-l-danger",
  },
};

const TIER_ORDER: PageClassification[] = [
  "top",
  "strong",
  "growing",
  "watchlist",
];

function formatSigned(val: number): string {
  if (val > 0) return `+${formatNumber(val)}`;
  return formatNumber(val);
}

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
  const [groupMode, setGroupMode] = useState<GroupMode>("flat");
  const [rightChartMode, setRightChartMode] = useState<RightChartMode>("format");
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sortKey, setSortKey] = useState<SortKey>("totalViews");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [exportingFleetPdf, setExportingFleetPdf] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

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

    const getVal = (r: MonthlyRow, k: SortKey): number | null => {
      if (k === "totalPublished") {
        return r.totalPublished ?? r.reelsUploaded + (r.feedPostsUploaded ?? 0);
      }
      if (k === "reelOnlyViews") return r.reelOnlyViews ?? null;
      if (k === "feedPostViews") return r.feedPostViews ?? null;
      if (k === "avgViewsPerItem") return r.avgViewsPerItem ?? r.avgViewsPerReel;
      if (k === "followersEnd") return r.followersEnd ?? null;
      if (k === "workRatePct") return r.workRatePct ?? r.completionPct;
      if (k === "totalViews") return r.totalViews;
      return null;
    };

    const mul = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortKey === "cityName") {
        return a.cityName.localeCompare(b.cityName) * mul;
      }
      const va = getVal(a, sortKey);
      const vb = getVal(b, sortKey);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va - vb) * mul;
    });
  }, [data, tierFilter, ownerFilter, search, sortKey, sortDir]);

  // Scoped all-format totals across currently visible rows
  const scopedTotals = useMemo(() => {
    let reelsUploaded = 0;
    let carouselsUploaded = 0;
    let singlePostsUploaded = 0;
    let feedPostsUploaded = 0;
    let totalViews = 0;
    let hasViews = false;
    let reelOnlyViews = 0;
    let hasReelViews = false;
    let carouselViews = 0;
    let hasCarouselViews = false;
    let singlePostViews = 0;
    let hasSinglePostViews = false;
    let feedPostViews = 0;
    let hasFeedPostViews = false;
    let followersEnd = 0;
    let hasFollowersEnd = false;
    let followersGained = 0;
    let hasFollowersGain = false;
    let followersStart = 0;
    let storiesShared = 0;
    let workDone = 0;
    let workTarget = 0;
    let completeDays = 0;
    let countableDays = 0;

    for (const r of filteredRows) {
      reelsUploaded += r.reelsUploaded;
      carouselsUploaded += r.carouselsUploaded ?? 0;
      singlePostsUploaded += r.singlePostsUploaded ?? 0;
      feedPostsUploaded +=
        r.feedPostsUploaded ??
        (r.carouselsUploaded ?? 0) + (r.singlePostsUploaded ?? 0);
      storiesShared += r.storiesShared;
      completeDays += r.daysComplete;
      countableDays += r.countableDays;
      workDone += r.workDone ?? 0;
      workTarget += r.workTarget ?? 0;

      if (r.totalViews !== null) {
        totalViews += r.totalViews;
        hasViews = true;
      }
      if (r.reelOnlyViews !== null && r.reelOnlyViews !== undefined) {
        reelOnlyViews += r.reelOnlyViews;
        hasReelViews = true;
      }
      if (r.carouselViews !== null && r.carouselViews !== undefined) {
        carouselViews += r.carouselViews;
        hasCarouselViews = true;
      }
      if (r.singlePostViews !== null && r.singlePostViews !== undefined) {
        singlePostViews += r.singlePostViews;
        hasSinglePostViews = true;
      }
      if (r.feedPostViews !== null && r.feedPostViews !== undefined) {
        feedPostViews += r.feedPostViews;
        hasFeedPostViews = true;
      }
      if (r.followersEnd !== null) {
        followersEnd += r.followersEnd;
        hasFollowersEnd = true;
      }
      if (r.followersGained !== null) {
        followersGained += r.followersGained;
        hasFollowersGain = true;
        followersStart += r.followersStart ?? 0;
      }
    }

    const totalPublished = reelsUploaded + feedPostsUploaded;

    return {
      count: filteredRows.length,
      reelsUploaded,
      carouselsUploaded,
      singlePostsUploaded,
      feedPostsUploaded,
      totalPublished,
      totalViews: hasViews ? totalViews : null,
      reelOnlyViews: hasReelViews ? reelOnlyViews : null,
      carouselViews: hasCarouselViews ? carouselViews : null,
      singlePostViews: hasSinglePostViews ? singlePostViews : null,
      feedPostViews: hasFeedPostViews ? feedPostViews : null,
      avgViewsPerItem:
        hasViews && totalPublished > 0
          ? Math.round(totalViews / totalPublished)
          : null,
      avgViewsPerReel:
        hasReelViews && reelsUploaded > 0
          ? Math.round(reelOnlyViews / reelsUploaded)
          : null,
      avgViewsPerCarousel:
        hasCarouselViews && carouselsUploaded > 0
          ? Math.round(carouselViews / carouselsUploaded)
          : null,
      avgViewsPerSinglePost:
        hasSinglePostViews && singlePostsUploaded > 0
          ? Math.round(singlePostViews / singlePostsUploaded)
          : null,
      followersEnd: hasFollowersEnd ? followersEnd : null,
      followersGained: hasFollowersGain ? followersGained : null,
      followerGrowthPct:
        hasFollowersGain && followersStart > 0
          ? Math.round((followersGained / followersStart) * 1000) / 10
          : null,
      storiesShared,
      workRatePct:
        workTarget > 0
          ? Math.round((workDone / workTarget) * 1000) / 10
          : countableDays > 0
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
      "Handler",
      "Tier",
      "Reels",
      "Carousels",
      "Photo Posts",
      "Total Published",
      "Reels Views",
      "Carousel Views",
      "Photo Post Views",
      "Total Views (All Formats)",
      "Avg Views / Item",
      "Avg Views / Reel",
      "Total Followers",
      "Followers Gained",
      "Stories Shared",
      "Monthly Execution %",
    ];
    const csvRows = filteredRows.map((r) => [
      data.cycle.label,
      r.cityName,
      r.username ? `@${r.username}` : "",
      r.ownerLabel,
      TIER_META[r.classification].label,
      String(r.reelsUploaded),
      String(r.carouselsUploaded ?? 0),
      String(r.singlePostsUploaded ?? 0),
      String(r.totalPublished ?? r.reelsUploaded + (r.feedPostsUploaded ?? 0)),
      r.reelOnlyViews !== null && r.reelOnlyViews !== undefined
        ? String(r.reelOnlyViews)
        : "",
      r.carouselViews !== null && r.carouselViews !== undefined
        ? String(r.carouselViews)
        : "",
      r.singlePostViews !== null && r.singlePostViews !== undefined
        ? String(r.singlePostViews)
        : "",
      r.totalViews !== null ? String(r.totalViews) : "",
      r.avgViewsPerItem !== null && r.avgViewsPerItem !== undefined
        ? String(r.avgViewsPerItem)
        : "",
      r.avgViewsPerReel !== null ? String(r.avgViewsPerReel) : "",
      r.followersEnd !== null ? String(r.followersEnd) : "",
      r.followersGained !== null ? String(r.followersGained) : "",
      String(r.storiesShared),
      r.workRatePct !== null && r.workRatePct !== undefined
        ? `${r.workRatePct}%`
        : r.completionPct !== null
          ? `${r.completionPct}%`
          : "",
    ]);

    const summaryRow = [
      data.cycle.label,
      `Fleet Total (${scopedTotals.count} pages)`,
      "",
      "",
      "—",
      scopedTotals.reelsUploaded,
      scopedTotals.carouselsUploaded,
      scopedTotals.singlePostsUploaded,
      scopedTotals.totalPublished,
      scopedTotals.reelOnlyViews ?? "",
      scopedTotals.carouselViews ?? "",
      scopedTotals.singlePostViews ?? "",
      scopedTotals.totalViews ?? "",
      scopedTotals.avgViewsPerItem ?? "",
      scopedTotals.avgViewsPerReel ?? "",
      scopedTotals.followersEnd ?? "",
      scopedTotals.followersGained ?? "",
      scopedTotals.storiesShared,
      scopedTotals.workRatePct !== null ? `${scopedTotals.workRatePct}%` : "",
    ];

    downloadCsv({
      filename: `clubx-tracker-all-format-views-${year}-${String(month).padStart(2, "0")}.csv`,
      headers,
      rows: csvRows,
      summaryRow,
      toastMessage: `Exported Monthly Views CSV (${data.cycle.label})`,
    });
  };

  const handleCopyMonthlySummary = async () => {
    if (!data) return;
    const text = buildMonthlyFleetReport({
      cycleLabel: data.cycle.label,
      totalViews: scopedTotals.totalViews,
      reelOnlyViews: scopedTotals.reelOnlyViews ?? 0,
      carouselViews: scopedTotals.carouselViews ?? 0,
      singlePostViews: scopedTotals.singlePostViews ?? 0,
      totalPublished: scopedTotals.totalPublished,
      totalFollowers: scopedTotals.followersEnd,
      fleetWorkPct: scopedTotals.workRatePct,
      rows: filteredRows.map((r) => ({
        cityName: r.cityName,
        username: r.username,
        ownerLabel: r.ownerLabel,
        totalViews: r.totalViews,
        reelOnlyViews: r.reelOnlyViews,
        carouselViews: r.carouselViews,
        singlePostViews: r.singlePostViews,
        reelsUploaded: r.reelsUploaded,
        carouselsUploaded: r.carouselsUploaded,
        singlePostsUploaded: r.singlePostsUploaded,
        followersEnd: r.followersEnd,
        followersGained: r.followersGained,
        storiesShared: r.storiesShared,
        workRatePct: r.workRatePct,
        completionPct: r.completionPct,
      })),
    });
    const ok = await copyTextToClipboard(
      text,
      `Copied ${data.cycle.label} Monthly Fleet Summary`
    );
    if (ok) {
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2200);
    }
  };

  const handleExportMonthlyFleetPdf = async () => {
    if (!data) return;
    setExportingFleetPdf(true);
    await exportMonthlyFleetPdf({
      cycleLabel: data.cycle.label,
      startDateKey: data.cycle.startDateKey,
      endDateKey: data.cycle.endDateKey,
      summary: {
        totalPages: scopedTotals.count,
        totalViews: scopedTotals.totalViews,
        reelOnlyViews: scopedTotals.reelOnlyViews ?? 0,
        carouselViews: scopedTotals.carouselViews ?? 0,
        singlePostViews: scopedTotals.singlePostViews ?? 0,
        totalPublished: scopedTotals.totalPublished,
        reelsUploaded: scopedTotals.reelsUploaded,
        carouselsUploaded: scopedTotals.carouselsUploaded,
        singlePostsUploaded: scopedTotals.singlePostsUploaded,
        avgViewsPerItem: scopedTotals.avgViewsPerItem,
        followersEnd: scopedTotals.followersEnd,
        followersGained: scopedTotals.followersGained,
        storiesShared: scopedTotals.storiesShared,
        fleetWorkPct: scopedTotals.workRatePct,
      },
      rows: filteredRows.map((r) => ({
        cityName: r.cityName,
        username: r.username,
        ownerLabel: r.ownerLabel,
        tierLabel: TIER_META[r.classification].short,
        reelsUploaded: r.reelsUploaded,
        carouselsUploaded: r.carouselsUploaded ?? 0,
        singlePostsUploaded: r.singlePostsUploaded ?? 0,
        reelOnlyViews: r.reelOnlyViews ?? null,
        feedPostViews:
          r.feedPostViews ?? (r.carouselViews ?? 0) + (r.singlePostViews ?? 0),
        totalViews: r.totalViews,
        avgViewsPerItem: r.avgViewsPerItem ?? r.avgViewsPerReel,
        followersEnd: r.followersEnd,
        followersGained: r.followersGained,
        storiesShared: r.storiesShared,
        workRatePct: r.workRatePct ?? r.completionPct,
      })),
    });
    setExportingFleetPdf(false);
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const activeFilterCount =
    (tierFilter !== "all" ? 1 : 0) + (ownerFilter !== "" ? 1 : 0);
  const hasFilters = activeFilterCount > 0 || search.trim() !== "";
  const years =
    data.availableYears && data.availableYears.length > 0
      ? data.availableYears
      : [now.getFullYear(), now.getFullYear() - 1];

  // Stacked bar chart: Reels + Carousels + Photo Posts per page (scales cleanly up to 20 pages full-width)
  const stackedChartData = [...filteredRows]
    .sort((a, b) => (b.totalViews ?? 0) - (a.totalViews ?? 0))
    .slice(0, 20)
    .map((r) => ({
      city: r.cityName,
      reels: r.reelOnlyViews ?? 0,
      carousels: r.carouselViews ?? 0,
      posts: r.singlePostViews ?? 0,
      total: r.totalViews ?? 0,
    }));

  const hasStackedChartData = stackedChartData.some((d) => d.total > 0);

  // Format Share chart data
  const totalViewsSafe = Math.max(1, scopedTotals.totalViews ?? 0);
  const formatChartData = [
    {
      format: "Reels",
      views: scopedTotals.reelOnlyViews ?? 0,
      count: scopedTotals.reelsUploaded,
      avg: scopedTotals.avgViewsPerReel,
      share: Math.round(((scopedTotals.reelOnlyViews ?? 0) / totalViewsSafe) * 1000) / 10,
      color: "var(--chart-reels)",
      dotClass: "bg-chart-reels",
      textClass: "text-chart-reels",
    },
    {
      format: "Carousels",
      views: scopedTotals.carouselViews ?? 0,
      count: scopedTotals.carouselsUploaded,
      avg: scopedTotals.avgViewsPerCarousel,
      share: Math.round(((scopedTotals.carouselViews ?? 0) / totalViewsSafe) * 1000) / 10,
      color: "var(--chart-carousels)",
      dotClass: "bg-chart-carousels",
      textClass: "text-chart-carousels",
    },
    {
      format: "Photo Posts",
      views: scopedTotals.singlePostViews ?? 0,
      count: scopedTotals.singlePostsUploaded,
      avg: scopedTotals.avgViewsPerSinglePost,
      share: Math.round(((scopedTotals.singlePostViews ?? 0) / totalViewsSafe) * 1000) / 10,
      color: "var(--chart-posts)",
      dotClass: "bg-chart-posts",
      textClass: "text-chart-posts",
    },
  ];

  const followersChartData = [...filteredRows]
    .sort((a, b) => (b.followersEnd ?? 0) - (a.followersEnd ?? 0))
    .slice(0, 20)
    .map((r) => ({
      city: r.cityName,
      followers: r.followersEnd ?? 0,
      delta: r.followersGained ?? 0,
    }));

  const hasFollowersChartData = followersChartData.some((d) => d.followers > 0);

  return (
    <div className="space-y-4">
      {/* 1. Unified Top Navbar */}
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
            ? "All-format monthly views (Reels + Carousels + Photo Posts), averages, followers & execution"
            : "Multi-year archive comparing locked month-end snapshots and late viral views"
        }
        actions={
          <>
            <div className="seg-group inline-flex h-8 items-center text-xs">
              <button
                type="button"
                onClick={() => setViewMode("monthly")}
                className={`inline-flex h-7 items-center rounded-[6px] px-2.5 font-semibold transition-colors duration-150 ${
                  viewMode === "monthly" ? "seg-item-active" : "seg-item"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setViewMode("yoy")}
                className={`inline-flex h-7 items-center rounded-[6px] px-2.5 font-semibold transition-colors duration-150 ${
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
                  className="input-dark h-8 rounded-lg px-2.5 text-xs font-semibold"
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
                  className="input-dark h-8 rounded-lg px-2.5 text-xs font-semibold tabular-nums"
                  aria-label="Select year"
                >
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <div className="inline-flex h-8 items-center divide-x divide-border overflow-hidden rounded-lg border border-border-strong bg-surface-2 text-xs">
                  <button
                    type="button"
                    onClick={handleCopyMonthlySummary}
                    title={`Copy ${data.cycle.label} Monthly Fleet Summary for WhatsApp / Slack`}
                    className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
                  >
                    {copiedSummary ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-success" />
                        <span className="text-success">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-primary-light" />
                        <span>Copy Summary</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={exportingFleetPdf}
                    onClick={handleExportMonthlyFleetPdf}
                    title={`Download Dark-Theme Monthly Fleet PDF (${data.cycle.label})`}
                    className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
                  >
                    <FileDown
                      className={`h-3.5 w-3.5 text-primary-light ${exportingFleetPdf ? "animate-pulse" : ""}`}
                    />
                    <span>{exportingFleetPdf ? "PDF..." : "PDF"}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="btn-primary-gradient inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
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
          {/* 2. Clean 5-Card All-Format KPI Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            <MetricCard
              label="Total Views (All Formats)"
              value={formatCompact(scopedTotals.totalViews)}
              badge={data.cycle.label}
              subtext={
                scopedTotals.totalViews !== null
                  ? `Reels ${formatCompact(scopedTotals.reelOnlyViews ?? 0)} · Car. ${formatCompact(scopedTotals.carouselViews ?? 0)} · Posts ${formatCompact(scopedTotals.singlePostViews ?? 0)}`
                  : "No view data this month"
              }
              tone="accent"
              icon={<TrendingUp className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Content Published"
              value={`${formatNumber(scopedTotals.totalPublished)} Items`}
              badge={`${scopedTotals.count} pages`}
              subtext={`${formatNumber(scopedTotals.reelsUploaded)} Reels · ${formatNumber(scopedTotals.carouselsUploaded)} Carousels · ${formatNumber(scopedTotals.singlePostsUploaded)} Posts`}
              tone="accent"
              icon={<Film className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Avg Views / Item"
              value={
                scopedTotals.avgViewsPerItem !== null
                  ? `${formatCompact(scopedTotals.avgViewsPerItem)} / item`
                  : "—"
              }
              subtext={`Reels ${formatCompact(scopedTotals.avgViewsPerReel)}/r · Car. ${formatCompact(scopedTotals.avgViewsPerCarousel)}/c · Posts ${formatCompact(scopedTotals.avgViewsPerSinglePost)}/p`}
              tone="default"
              icon={<BarChart3 className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Followers"
              value={
                scopedTotals.followersEnd !== null
                  ? `${formatNumber(scopedTotals.followersEnd)} Total`
                  : "—"
              }
              badge={
                scopedTotals.followersGained !== null
                  ? `${formatSigned(scopedTotals.followersGained)} net`
                  : undefined
              }
              subtext={
                scopedTotals.followerGrowthPct !== null &&
                scopedTotals.followerGrowthPct !== 0
                  ? `${scopedTotals.followerGrowthPct > 0 ? "+" : ""}${scopedTotals.followerGrowthPct}% in ${data.cycle.label}`
                  : `Live across ${scopedTotals.count} pages`
              }
              tone={(scopedTotals.followersGained ?? 0) < 0 ? "warning" : "success"}
              icon={<UserPlus className="h-3.5 w-3.5" />}
            />
            <MetricCard
              label="Monthly Execution"
              value={formatPct(scopedTotals.workRatePct)}
              badge={`${formatNumber(scopedTotals.storiesShared)} Stories`}
              subtext={`Day ${data.cycle.elapsedDays} of ${data.cycle.totalDays} · Reels + Stories`}
              tone={
                (scopedTotals.workRatePct ?? 0) >= 75
                  ? "success"
                  : (scopedTotals.workRatePct ?? 0) > 0
                    ? "warning"
                    : "default"
              }
              icon={<CheckCircle2 className="h-3.5 w-3.5" />}
            />
          </div>

          {/* 3A. Full-Width Left-to-Right: Monthly Views by Page (All Formats) */}
          <section className="card-surface p-5">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-fg">
                  Monthly Views by Page — All Formats ({data.cycle.label})
                </h2>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[11px] text-fg-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-chart-reels" />
                    Reels ({formatCompact(scopedTotals.reelOnlyViews ?? 0)})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-chart-carousels" />
                    Carousels ({formatCompact(scopedTotals.carouselViews ?? 0)})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-chart-posts" />
                    Photo Posts ({formatCompact(scopedTotals.singlePostViews ?? 0)})
                  </span>
                </p>
              </div>

              <div className="glow-border glow-1 flex flex-wrap items-center gap-3.5 rounded-lg border border-border bg-surface-2 px-3 py-1.5 text-[11px] tabular-nums">
                <div>
                  <span className="text-fg-subtle">Total </span>
                  <strong className="font-bold text-fg">
                    {formatCompact(scopedTotals.totalViews)}
                  </strong>
                </div>
                <span className="h-3 w-px bg-border-strong" />
                <div>
                  <span className="text-fg-subtle">Published </span>
                  <strong className="font-bold text-fg">
                    {formatNumber(scopedTotals.totalPublished)}
                  </strong>
                </div>
                <span className="h-3 w-px bg-border-strong" />
                <div>
                  <span className="text-fg-subtle">Avg / Item </span>
                  <strong className="font-bold text-primary-light">
                    {formatCompact(scopedTotals.avgViewsPerItem)}
                  </strong>
                </div>
              </div>
            </div>

            <div style={{ height: 240 }}>
              {!hasStackedChartData ? (
                <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                  No view data available for {data.cycle.label}.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={240}>
                  <BarChart
                    data={stackedChartData}
                    margin={{ top: 6, right: 16, left: 4, bottom: 8 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="var(--chart-grid)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="city"
                      interval={0}
                      height={stackedChartData.length > 10 ? 44 : 28}
                      angle={stackedChartData.length > 10 ? -22 : 0}
                      textAnchor={stackedChartData.length > 10 ? "end" : "middle"}
                      tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                      tickFormatter={(v) => formatCompact(Number(v))}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                    />
                    <Tooltip
                      cursor={{ fill: "var(--primary-soft)" }}
                      formatter={(v, name) => [
                        formatNumber(Number(v)),
                        name === "reels"
                          ? "Reels Views"
                          : name === "carousels"
                            ? "Carousel Views"
                            : "Photo Post Views",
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
                      dataKey="reels"
                      stackId="views"
                      fill="var(--chart-reels)"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={48}
                    />
                    <Bar
                      dataKey="carousels"
                      stackId="views"
                      fill="var(--chart-carousels)"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={48}
                    />
                    <Bar
                      dataKey="posts"
                      stackId="views"
                      fill="var(--chart-posts)"
                      radius={[5, 5, 0, 0]}
                      maxBarSize={48}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          {/* 3B. Full-Width Left-to-Right: Views by Content Format (with Followers Toggle) */}
          <section className="card-surface p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-fg">
                  {rightChartMode === "format"
                    ? `Views by Content Format (${data.cycle.label})`
                    : `Total Followers by Page (${data.cycle.label})`}
                </h2>
                <p className="mt-0.5 text-[11px] text-fg-muted">
                  {rightChartMode === "format"
                    ? "Exact contribution of Reels, Carousels, and Photo Posts across all pages"
                    : "Current live follower count across connected city pages"}
                </p>
              </div>
              <div className="seg-group inline-flex h-8 items-center text-[11px]">
                <button
                  type="button"
                  onClick={() => setRightChartMode("format")}
                  className={`inline-flex h-7 items-center rounded-[6px] px-3 font-semibold transition-colors ${
                    rightChartMode === "format" ? "seg-item-active" : "seg-item"
                  }`}
                >
                  Content Formats
                </button>
                <button
                  type="button"
                  onClick={() => setRightChartMode("followers")}
                  className={`inline-flex h-7 items-center rounded-[6px] px-3 font-semibold transition-colors ${
                    rightChartMode === "followers" ? "seg-item-active" : "seg-item"
                  }`}
                >
                  Followers by Page
                </button>
              </div>
            </div>

            {rightChartMode === "format" ? (
              !hasStackedChartData ? (
                <div className="glow-border glow-1 flex h-40 items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                  No format view data available for {data.cycle.label}.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-center">
                  {/* Left-to-right horizontal format bar chart */}
                  <div className="lg:col-span-7" style={{ height: 185 }}>
                    <ResponsiveContainer width="100%" height={185}>
                      <BarChart
                        data={formatChartData}
                        layout="vertical"
                        margin={{ top: 4, right: 24, left: 8, bottom: 4 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="var(--chart-grid)"
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 10.5, fill: "var(--text-muted)" }}
                          tickFormatter={(v) => formatCompact(Number(v))}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="format"
                          tick={{ fontSize: 11.5, fill: "var(--text)" }}
                          axisLine={false}
                          tickLine={false}
                          width={84}
                        />
                        <Tooltip
                          cursor={{ fill: "var(--primary-soft)" }}
                          formatter={(v, _name, item) => {
                            const payload = item?.payload as {
                              count?: number;
                              share?: number;
                            };
                            return [
                              `${formatNumber(Number(v))} views (${payload?.share ?? 0}% · ${payload?.count ?? 0} published)`,
                              "Format Total",
                            ];
                          }}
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
                        <Bar dataKey="views" radius={[0, 6, 6, 0]} barSize={28}>
                          {formatChartData.map((entry) => (
                            <Cell key={entry.format} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Right side: 3 crisp horizontal format breakdown cards */}
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:col-span-5 lg:grid-cols-1">
                    {formatChartData.map((item) => (
                      <div
                        key={item.format}
                        className="glow-border glow-1 flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${item.dotClass}`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-fg">
                              {item.format}
                            </div>
                            <div className="text-[10.5px] tabular-nums text-fg-muted">
                              {formatNumber(item.count)} published ·{" "}
                              {item.avg !== null
                                ? `${formatCompact(item.avg)} avg`
                                : "—"}
                            </div>
                          </div>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <div
                            className={`font-display text-sm font-bold ${item.textClass}`}
                          >
                            {formatCompact(item.views)}
                          </div>
                          <div className="text-[10.5px] font-semibold text-fg-subtle">
                            {item.share}% share
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            ) : (
              <div style={{ height: 215 }}>
                {!hasFollowersChartData ? (
                  <div className="glow-border glow-1 flex h-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2-dim px-4 text-center text-xs text-fg-muted">
                    No follower data available for {data.cycle.label}.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={215}>
                    <BarChart
                      data={followersChartData}
                      margin={{ top: 6, right: 16, left: 4, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="var(--chart-grid)"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="city"
                        interval={0}
                        height={followersChartData.length > 10 ? 44 : 28}
                        angle={followersChartData.length > 10 ? -22 : 0}
                        textAnchor={followersChartData.length > 10 ? "end" : "middle"}
                        tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                        tickFormatter={(v) => formatCompact(Number(v))}
                        axisLine={false}
                        tickLine={false}
                        width={42}
                      />
                      <Tooltip
                        cursor={{ fill: "var(--primary-soft)" }}
                        formatter={(v, _name, item) => {
                          const delta =
                            (item?.payload as { delta?: number })?.delta ?? 0;
                          return [
                            `${formatNumber(Number(v))} total (${formatSigned(delta)} net)`,
                            "Followers",
                          ];
                        }}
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
                        dataKey="followers"
                        fill="var(--success)"
                        radius={[5, 5, 0, 0]}
                        maxBarSize={54}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            )}
          </section>

          {/* 4. Sleek Single-Row Toolbar (Zero Clutter) */}
          <div className="card-panel p-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search city page, @handle, or handler..."
                  className="input-dark h-8 w-full rounded-lg pl-8 pr-3 text-xs"
                />
              </div>

              <div className="seg-group inline-flex h-8 items-center text-[11px]">
                {(
                  [
                    { id: "flat", label: "All Pages" },
                    { id: "tier", label: "By Tier" },
                    { id: "owner", label: "By Handler" },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setGroupMode(g.id)}
                    className={`inline-flex h-7 items-center rounded-[6px] px-2.5 font-semibold transition-colors duration-150 ${
                      groupMode === g.id ? "seg-item-active" : "seg-item"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {/* Unified Filter Popover */}
              <div className="relative" ref={filterRef}>
                <button
                  type="button"
                  onClick={() => setFilterOpen((o) => !o)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                    activeFilterCount > 0
                      ? "border-primary-border bg-primary-soft text-primary-light"
                      : "border-border-strong bg-surface-2 text-fg-muted hover:bg-surface-3 hover:text-fg"
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  <span>Filter</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-primary px-1 text-[10px] font-bold text-white">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                {filterOpen && (
                  <div className="glow-border glow-2 absolute right-0 top-10 z-30 w-64 rounded-xl border border-border-strong bg-surface-2 p-3 shadow-xl space-y-3">
                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                        Performance Tier
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setTierFilter("all")}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                            tierFilter === "all" ? "chip-filter-active" : "chip-filter"
                          }`}
                        >
                          All ({data.summary.totalPages})
                        </button>
                        {TIER_ORDER.map((tier) => (
                          <button
                            key={tier}
                            type="button"
                            onClick={() => setTierFilter(tier)}
                            className={`rounded-md px-2 py-1 text-[11px] font-medium ${
                              tierFilter === tier ? "chip-filter-active" : "chip-filter"
                            }`}
                          >
                            {TIER_META[tier].short} ({data.summary.tierCounts[tier]})
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                        Handler
                      </div>
                      <select
                        value={ownerFilter}
                        onChange={(e) => setOwnerFilter(e.target.value)}
                        className="input-dark h-8 w-full rounded-lg px-2.5 text-xs font-medium"
                      >
                        <option value="">All Handlers ({owners.length})</option>
                        {owners.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </div>

                    {hasFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setTierFilter("all");
                          setOwnerFilter("");
                          setSearch("");
                          setFilterOpen(false);
                        }}
                        className="btn-secondary-dark inline-flex w-full items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-semibold"
                      >
                        <X className="h-3.5 w-3.5" /> Reset Filters
                      </button>
                    )}
                  </div>
                )}
              </div>

              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setTierFilter("all");
                    setOwnerFilter("");
                    setSearch("");
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-strong bg-surface-2 px-2 text-xs font-medium text-fg-muted hover:bg-surface-3 hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 5. Clean All-Format Performance Table (9 Aligned Columns, Zero Pseudo-Element Shift) */}
          <div className="card-surface overflow-hidden">
            {filteredRows.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  icon={<TrendingUp className="h-4 w-4" />}
                  title="No pages match this filter"
                  description="Reset filters or select another month to view all-format monthly views and growth."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1020px] table-fixed border-collapse text-left text-xs">
                  <colgroup>
                    <col className="w-[18%]" />
                    <col className="w-[13%]" />
                    <col className="w-[11%]" />
                    <col className="w-[13%]" />
                    <col className="w-[12%]" />
                    <col className="w-[9%]" />
                    <col className="w-[9%]" />
                    <col className="w-[8%]" />
                    <col className="w-[7%]" />
                  </colgroup>
                  <thead className="bg-surface-2">
                    <tr className="border-b border-border text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                      <th className="border-r border-border px-3.5 py-2.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("cityName")}
                          className="inline-flex items-center gap-1 transition-colors hover:text-fg"
                        >
                          Instagram Page
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalPublished")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Published
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("reelOnlyViews")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Reels Views
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("feedPostViews")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Car. &amp; Post Views
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("totalViews")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Total Views
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("avgViewsPerItem")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Avg / Item
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("followersEnd")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Followers
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="border-r border-border px-3 py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort("workRatePct")}
                          className="inline-flex items-center justify-end gap-1 transition-colors hover:text-fg"
                        >
                          Execution
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">
                        Report
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-surface">
                    {groupedSections.map((group) => {
                      const isCollapsed = Boolean(collapsedGroups[group.id]);
                      const gReels = group.rows.reduce((s, r) => s + r.reelsUploaded, 0);
                      const gCar = group.rows.reduce((s, r) => s + (r.carouselsUploaded ?? 0), 0);
                      const gPosts = group.rows.reduce((s, r) => s + (r.singlePostsUploaded ?? 0), 0);
                      const gPub = gReels + gCar + gPosts;
                      const gReelViews = group.rows.reduce((s, r) => s + (r.reelOnlyViews ?? 0), 0);
                      const gFeedViews = group.rows.reduce((s, r) => s + (r.feedPostViews ?? 0), 0);
                      const gTotalViews = group.rows.reduce((s, r) => s + (r.totalViews ?? 0), 0);
                      const hasGViews = group.rows.some((r) => r.totalViews !== null);
                      const gAvgItem = hasGViews && gPub > 0 ? Math.round(gTotalViews / gPub) : null;
                      const gFollowersEnd = group.rows.reduce((s, r) => s + (r.followersEnd ?? 0), 0);
                      const hasGFollowers = group.rows.some((r) => r.followersEnd !== null);
                      const gWorkDone = group.rows.reduce((s, r) => s + (r.workDone ?? 0), 0);
                      const gWorkTarget = group.rows.reduce((s, r) => s + (r.workTarget ?? 0), 0);
                      const gWorkRate =
                        gWorkTarget > 0
                          ? Math.round((gWorkDone / gWorkTarget) * 1000) / 10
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
                              className={`cursor-pointer border-y border-border border-l-[3px] bg-surface-2 transition-colors duration-150 hover:bg-surface-3 ${tierBorder}`}
                            >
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
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                                {formatNumber(gPub)} items
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-primary-light">
                                {formatCompact(gReelViews)}
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-info">
                                {formatCompact(gFeedViews)}
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-bold tabular-nums text-fg">
                                {hasGViews ? formatCompact(gTotalViews) : "—"}
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg-muted">
                                {formatCompact(gAvgItem)}
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                                {hasGFollowers ? formatNumber(gFollowersEnd) : "—"}
                              </td>
                              <td className="border-r border-border px-3 py-2 text-right font-semibold tabular-nums text-fg">
                                {formatPct(gWorkRate)}
                              </td>
                              <td className="px-2.5 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                                Subtotal
                              </td>
                            </tr>
                          )}

                          {!isCollapsed &&
                            group.rows.map((r) => {
                              const tierInfo = TIER_META[r.classification];
                              const carCount = r.carouselsUploaded ?? 0;
                              const postCount = r.singlePostsUploaded ?? 0;
                              const pubCount =
                                r.totalPublished ??
                                r.reelsUploaded + carCount + postCount;
                              const carViews = r.carouselViews ?? 0;
                              const postViews = r.singlePostViews ?? 0;
                              const feedViews = r.feedPostViews ?? carViews + postViews;
                              const workPct = r.workRatePct ?? r.completionPct;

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
                                        className="truncate font-semibold text-fg transition-colors hover:text-primary-light"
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

                                  {/* Col 2: Published (Reels + Carousels + Posts) */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div className="font-bold tabular-nums text-fg">
                                      {formatNumber(pubCount)} items
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-muted whitespace-nowrap">
                                      {r.reelsUploaded}R
                                      {carCount > 0 ? ` · ${carCount}C` : ""}
                                      {postCount > 0 ? ` · ${postCount}P` : ""}
                                    </div>
                                  </td>

                                  {/* Col 3: Reels Views */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div className="font-bold tabular-nums text-primary-light">
                                      {r.reelOnlyViews !== null &&
                                      r.reelOnlyViews !== undefined
                                        ? formatCompact(r.reelOnlyViews)
                                        : "—"}
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-subtle">
                                      {r.avgViewsPerReel !== null
                                        ? `${formatCompact(r.avgViewsPerReel)}/reel`
                                        : `${r.reelsUploaded} reels`}
                                    </div>
                                  </td>

                                  {/* Col 4: Carousels & Photo Posts Views */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div className="font-bold tabular-nums text-info">
                                      {carCount + postCount > 0
                                        ? formatCompact(feedViews)
                                        : "—"}
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-subtle whitespace-nowrap">
                                      {carCount > 0 || postCount > 0
                                        ? [
                                            carCount > 0
                                              ? `Car ${formatCompact(carViews)}`
                                              : null,
                                            postCount > 0
                                              ? `Post ${formatCompact(postViews)}`
                                              : null,
                                          ]
                                            .filter(Boolean)
                                            .join(" · ")
                                        : "No carousels/posts"}
                                    </div>
                                  </td>

                                  {/* Col 5: Total Views (All Formats) */}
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
                                          {Math.abs(Math.round(r.viewsDeltaPct))}%
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-subtle">
                                      {r.totalViews && r.totalViews > 0
                                        ? `${Math.round(((r.reelOnlyViews ?? 0) / r.totalViews) * 100)}% Reels`
                                        : "All formats"}
                                    </div>
                                  </td>

                                  {/* Col 6: Avg / Item (True All-Format Avg) */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div className="font-semibold tabular-nums text-fg">
                                      {formatCompact(r.avgViewsPerItem ?? r.avgViewsPerReel)}
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-subtle">
                                      per item
                                    </div>
                                  </td>

                                  {/* Col 7: Followers */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div className="font-bold tabular-nums text-fg">
                                      {r.followersEnd !== null
                                        ? formatNumber(r.followersEnd)
                                        : "—"}
                                    </div>
                                    <div
                                      className={`mt-0.5 text-[10px] font-semibold tabular-nums ${
                                        r.followersGained === null
                                          ? "text-fg-subtle"
                                          : r.followersGained > 0
                                            ? "text-success"
                                            : r.followersGained < 0
                                              ? "text-danger"
                                              : "text-fg-muted"
                                      }`}
                                    >
                                      {r.followersGained !== null
                                        ? `${formatSigned(r.followersGained)} net`
                                        : "No baseline"}
                                    </div>
                                  </td>

                                  {/* Col 8: Monthly Execution % + Stories */}
                                  <td className="border-r border-border px-3 py-2.5 text-right">
                                    <div
                                      className={`font-bold tabular-nums ${
                                        workPct === null
                                          ? "text-fg-subtle"
                                          : workPct >= 80
                                            ? "text-success"
                                            : workPct > 0
                                              ? "text-warning"
                                              : "text-danger"
                                      }`}
                                    >
                                      {formatPct(workPct)}
                                    </div>
                                    <div className="mt-0.5 text-[10px] tabular-nums text-fg-subtle whitespace-nowrap">
                                      {formatNumber(r.storiesShared)} Stories
                                    </div>
                                  </td>

                                  {/* Col 9: Monthly Report & Executive PDF */}
                                  <td className="px-2.5 py-2.5 text-right">
                                    <div className="inline-flex items-center justify-end gap-1">
                                      <Link
                                        href={`/history/report/${r.pageId}?year=${year}&month=${month}`}
                                        className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold"
                                        title={`Open ${r.cityName} monthly report`}
                                      >
                                        <FileBarChart2 className="h-3 w-3 text-primary-light" />
                                        View
                                      </Link>
                                      <button
                                        type="button"
                                        disabled={exportingPdfId === r.pageId}
                                        onClick={async () => {
                                          setExportingPdfId(r.pageId);
                                          await exportCityExecutivePdf(r.pageId, {
                                            year,
                                            month,
                                            includeFullCycleLog: true,
                                          });
                                          setExportingPdfId(null);
                                        }}
                                        className="btn-secondary-dark inline-flex items-center justify-center rounded-md px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                                        title={`Download ${r.cityName} branded Executive PDF (${data.cycle.label})`}
                                      >
                                        <FileDown
                                          className={`h-3.5 w-3.5 text-primary-light ${
                                            exportingPdfId === r.pageId
                                              ? "animate-pulse"
                                              : ""
                                          }`}
                                        />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}
                  </tbody>

                  {/* Clean Fleet Totals Footer (Exact 9 Columns Aligned) */}
                  <tfoot className="border-t-2 border-border-strong bg-surface-2 font-semibold text-fg">
                    <tr>
                      <td className="border-r border-border px-3.5 py-2.5">
                        Total ({scopedTotals.count}{" "}
                        {scopedTotals.count === 1 ? "page" : "pages"})
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                        <div>{formatNumber(scopedTotals.totalPublished)} items</div>
                        <div className="text-[10px] font-normal text-fg-muted">
                          {scopedTotals.reelsUploaded}R · {scopedTotals.carouselsUploaded}C · {scopedTotals.singlePostsUploaded}P
                        </div>
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums text-primary-light">
                        <div>{formatCompact(scopedTotals.reelOnlyViews)}</div>
                        <div className="text-[10px] font-normal text-fg-subtle">
                          {formatCompact(scopedTotals.avgViewsPerReel)}/r
                        </div>
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums text-info">
                        <div>{formatCompact(scopedTotals.feedPostViews)}</div>
                        <div className="text-[10px] font-normal text-fg-subtle">
                          C {formatCompact(scopedTotals.carouselViews ?? 0)} · P {formatCompact(scopedTotals.singlePostViews ?? 0)}
                        </div>
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right font-bold tabular-nums">
                        {formatCompact(scopedTotals.totalViews)}
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums text-fg-muted">
                        {formatCompact(scopedTotals.avgViewsPerItem)}
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                        <div>
                          {scopedTotals.followersEnd !== null
                            ? formatNumber(scopedTotals.followersEnd)
                            : "—"}
                        </div>
                        <div className="text-[10px] font-normal text-fg-muted">
                          {scopedTotals.followersGained !== null
                            ? `${formatSigned(scopedTotals.followersGained)} net`
                            : "—"}
                        </div>
                      </td>
                      <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                        <div>{formatPct(scopedTotals.workRatePct)}</div>
                        <div className="text-[10px] font-normal text-fg-muted">
                          {formatNumber(scopedTotals.storiesShared)}S
                        </div>
                      </td>
                      <td className="px-2.5 py-2.5 text-right text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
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
