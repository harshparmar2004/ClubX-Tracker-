"use client";

import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpDown,
  ArrowUpRight,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileBarChart2,
  FileDown,
  Film,
  Filter,
  Images,
  LayoutGrid,
  List,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import { ProgressBar } from "@/components/ui/ProgressBar";
import {
  CopyLinkButton,
  ReelLinkPills,
  type DayReelLinkItem,
} from "@/components/ui/ReelLinkPills";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { copyTextToClipboard } from "@/lib/export/clipboard";
import { downloadCsv } from "@/lib/export/csv";
import { exportWeeklyFleetPdf } from "@/lib/pdf/executive-pdf";
import { PageStatusChip } from "@/components/ui/StatusChip";
import {
  fetchJsonCached,
  getCachedJson,
  setCachedJson,
} from "@/lib/cache/client-cache";
import type { ContentKind, DailyStatus, PageSafe, Story } from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatDateTimeShort,
  formatNumber,
  formatPct,
  formatRelativeTime,
} from "@/lib/format";
import type { PageCycleMetrics } from "@/lib/metrics/analytics";
import {
  formatPostsCarouselsSummary,
  getContentKindLabel,
} from "@/lib/metrics/media";
import { buildWeeklyBehindReport } from "@/lib/format-report";
import { addDaysToDateKey } from "@/lib/metrics/timezone";

interface DayCellData {
  date: string;
  is_today: boolean;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  status: DailyStatus;
  work_pct: number | null;
  reel_views: number | null;
  reels?: DayReelLinkItem[];
  posts?: DayReelLinkItem[];
}

interface PageRow extends PageSafe {
  token_days_left: number | null;
  effective_story_min: number;
  effective_reel_min: number;
  today: {
    date: string;
    stories_count: number;
    reels_count: number;
    story_min: number;
    reel_min: number;
    status: DailyStatus;
    reel_views_that_day: number | null;
  };
  last7Days: DayCellData[];
  last7Summary: {
    daysComplete: number;
    daysPartial: number;
    daysMissed: number;
    daysIncomplete: number;
    countableDays: number;
    completionPct: number | null;
    prevCompletionPct: number | null;
    wowDeltaPct: number | null;
    avgWorkPct: number | null;
    prevAvgWorkPct?: number | null;
    wowWorkDeltaPct?: number | null;
    totalStories: number;
    totalStoriesTarget: number;
    totalReels: number;
    totalReelsTarget: number;
    totalPosts?: number;
    totalCarousels?: number;
    totalSinglePosts?: number;
    reelViews7d: number | null;
  };
  cycle: PageCycleMetrics;
}

type PerfFilter = "all" | "strong" | "below80" | "missed7d" | "errors";
type SortKey = "rate7d" | "avgWork7d" | "stories7d" | "views" | "city";

function formatShortHeader(dateKey: string, isToday: boolean): {
  top: string;
  bottom: string;
} {
  const d = new Date(`${dateKey}T12:00:00Z`);
  const dayNum = dateKey.slice(8);
  const weekday = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(d);
  return {
    top: isToday ? "Today" : weekday,
    bottom: `${d.getUTCMonth() + 1}/${dayNum}`,
  };
}

function cellTheme(
  status: DailyStatus,
  isEmpty = false,
  isToday = false
): {
  card: string;
  pct: string;
  sub: string;
} {
  const todayGlow = "glow-border glow-3 glow-hover";
  if (status === "complete") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-success glow-hover"} border-success-border bg-success-soft hover:border-success`,
      pct: "text-success",
      sub: "text-fg",
    };
  }
  if (status === "partial") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-warning glow-hover"} border-warning-border bg-warning-soft hover:border-warning`,
      pct: "text-warning",
      sub: "text-fg",
    };
  }
  if (status === "missed") {
    return {
      card: `${isToday ? todayGlow : "glow-border glow-danger glow-hover"} border-danger-border bg-danger-soft hover:border-danger`,
      pct: "text-danger",
      sub: "text-fg",
    };
  }
  if (isEmpty) {
    return {
      card: isToday
        ? `${todayGlow} border-border bg-surface-2 hover:border-border-strong hover:bg-surface-3`
        : "border-border bg-surface-2 hover:border-border-strong hover:bg-surface-3 hover:-translate-y-px",
      pct: "text-fg-faint",
      sub: "text-fg-subtle",
    };
  }
  return {
    card: `${isToday ? todayGlow : "glow-border glow-incomplete glow-hover"} border-incomplete-border bg-incomplete-soft hover:border-incomplete`,
    pct: "text-incomplete",
    sub: "text-fg-muted",
  };
}

function rowRailClass(pct: number | null): string {
  if (pct === null) return "border-l-incomplete";
  if (pct >= 85) return "border-l-success";
  if (pct >= 70) return "border-l-primary";
  if (pct >= 50) return "border-l-warning";
  return "border-l-danger";
}

export default function WeeklyTrackingPage() {
  const initialWeekly = getCachedJson<{
    pages?: PageRow[];
    last7Dates?: string[];
    cycleLabel?: string;
    todayKey?: string;
    isCurrentWeek?: boolean;
    timezone?: string;
    endDateKey?: string;
  }>("/api/pages");
  // Keep endDate === "" when viewing the current week so URL stays canonical ("/api/pages")
  const [endDate, setEndDate] = useState<string>("");
  const [pages, setPages] = useState<PageRow[] | null>(
    Array.isArray(initialWeekly?.pages) ? initialWeekly.pages : null
  );
  const [last7Dates, setLast7Dates] = useState<string[]>(
    initialWeekly?.last7Dates || []
  );
  const [cycleLabel, setCycleLabel] = useState(initialWeekly?.cycleLabel || "");
  const [todayKey, setTodayKey] = useState(initialWeekly?.todayKey || "");
  const [isCurrentWeek, setIsCurrentWeek] = useState(
    initialWeekly?.isCurrentWeek ?? true
  );
  const [timezone, setTimezone] = useState(
    initialWeekly?.timezone || "Asia/Kolkata"
  );

  const [viewMode, setViewMode] = useState<"matrix" | "grid">("matrix");
  const [copiedBehind, setCopiedBehind] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Auto-select Mobile-First Cards view on narrow screens (< 768px) for 10:30 PM phone checks
  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setViewMode("grid");
    }
  }, []);
  const [query, setQuery] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [perfFilter, setPerfFilter] = useState<PerfFilter>("all");
  const [sortBy, setSortBy] = useState<SortKey>("rate7d");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const pickerRef = useRef<HTMLDivElement>(null);

  // Day cell click drawer
  const [selectedCell, setSelectedCell] = useState<{
    page: PageRow;
    day: DayCellData;
  } | null>(null);
  const [cellDetail, setCellDetail] = useState<{
    stories: Story[];
    reels: Array<{
      id: string;
      posted_at: string;
      permalink: string | null;
      caption: string | null;
      content_kind?: ContentKind;
      views: number | null;
      reach: number | null;
      likes: number | null;
    }>;
    posts: Array<{
      id: string;
      posted_at: string;
      permalink: string | null;
      caption: string | null;
      content_kind?: ContentKind;
      views: number | null;
      reach: number | null;
      likes: number | null;
    }>;
  } | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const loadSeqRef = useRef(0);

  const load = useCallback(async (targetEnd?: string) => {
    const seq = ++loadSeqRef.current;
    const qs = targetEnd ? `?endDate=${encodeURIComponent(targetEnd)}` : "";
    const url = `/api/pages${qs}`;
    const cached = getCachedJson<{
      pages?: PageRow[];
      last7Dates?: string[];
      cycleLabel?: string;
      todayKey?: string;
      isCurrentWeek?: boolean;
      timezone?: string;
      endDateKey?: string;
    }>(url);
    if (cached && Array.isArray(cached.pages)) {
      setPages(cached.pages);
      setLast7Dates(cached.last7Dates || []);
      setCycleLabel(cached.cycleLabel || "");
      setTodayKey(cached.todayKey || "");
      setIsCurrentWeek(Boolean(cached.isCurrentWeek));
      setTimezone(cached.timezone || "Asia/Kolkata");
    }
    try {
      const data = await fetchJsonCached<{
        pages?: PageRow[];
        last7Dates?: string[];
        cycleLabel?: string;
        todayKey?: string;
        isCurrentWeek?: boolean;
        timezone?: string;
        endDateKey?: string;
      }>(url, { staleMs: 25_000 });
      if (seq !== loadSeqRef.current) return;
      if (!data || !Array.isArray(data.pages)) return;
      setPages(data.pages);
      setLast7Dates(data.last7Dates || []);
      setCycleLabel(data.cycleLabel || "");
      setTodayKey(data.todayKey || "");
      setIsCurrentWeek(Boolean(data.isCurrentWeek));
      setTimezone(data.timezone || "Asia/Kolkata");
      if (data.endDateKey) {
        setCachedJson(`/api/pages?endDate=${encodeURIComponent(data.endDateKey)}`, data);
        if (data.isCurrentWeek) {
          setCachedJson("/api/pages", data);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    }
  }, []);

  useEffect(() => {
    load(endDate || undefined);
  }, [endDate, load]);

  const owners = useMemo(() => {
    if (!pages) return [];
    return Array.from(
      new Set(pages.map((p) => p.owner_label).filter(Boolean))
    ).sort();
  }, [pages]);

  const pickerCandidates = useMemo(() => {
    if (!pages) return [];
    const q = pickerSearch.trim().toLowerCase();
    return pages.filter(
      (p) =>
        !q ||
        p.city_name.toLowerCase().includes(q) ||
        (p.username || "").toLowerCase().includes(q) ||
        p.owner_label.toLowerCase().includes(q)
    );
  }, [pages, pickerSearch]);

  const togglePageSelection = (pageId: string) => {
    setSelectedPageIds((prev) =>
      prev.includes(pageId)
        ? prev.filter((id) => id !== pageId)
        : [...prev, pageId]
    );
  };

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir(key === "city" ? "asc" : "desc");
    }
  };

  const filtered = useMemo(() => {
    if (!pages) return [];
    const q = query.trim().toLowerCase();
    const list = pages.filter((p) => {
      if (selectedPageIds.length > 0 && !selectedPageIds.includes(p.id)) {
        return false;
      }
      if (ownerFilter && p.owner_label !== ownerFilter) return false;
      if (
        perfFilter === "strong" &&
        (p.last7Summary?.completionPct ?? -1) < 80
      ) {
        return false;
      }
      if (
        perfFilter === "below80" &&
        (p.last7Summary?.completionPct === null ||
          p.last7Summary?.completionPct === undefined ||
          p.last7Summary.completionPct >= 80)
      ) {
        return false;
      }
      if (perfFilter === "missed7d" && (p.last7Summary?.daysMissed ?? 0) === 0) {
        return false;
      }
      if (perfFilter === "errors" && p.status !== "error") {
        return false;
      }
      if (!q) return true;
      return (
        p.city_name.toLowerCase().includes(q) ||
        (p.username || "").toLowerCase().includes(q) ||
        p.owner_label.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      if (sortBy === "city") {
        return a.city_name.localeCompare(b.city_name) * dir;
      }
      if (sortBy === "stories7d") {
        return (
          ((a.last7Summary?.totalStories ?? 0) -
            (b.last7Summary?.totalStories ?? 0)) *
          dir
        );
      }
      if (sortBy === "avgWork7d") {
        return (
          ((a.last7Summary?.avgWorkPct ?? -1) -
            (b.last7Summary?.avgWorkPct ?? -1)) *
          dir
        );
      }
      if (sortBy === "views") {
        return (
          ((a.cycle?.cycleReelViews ?? -1) - (b.cycle?.cycleReelViews ?? -1)) *
          dir
        );
      }
      const diff =
        ((a.last7Summary?.completionPct ?? -1) -
          (b.last7Summary?.completionPct ?? -1)) *
        dir;
      if (diff !== 0) return diff;
      return (
        ((a.last7Summary?.avgWorkPct ?? -1) -
          (b.last7Summary?.avgWorkPct ?? -1)) *
        dir
      );
    });
  }, [pages, selectedPageIds, query, ownerFilter, perfFilter, sortBy, sortDir]);

  // Scoped fleet rollups + per-day column totals for <tfoot>
  const fleet7d = useMemo(() => {
    let complete = 0;
    let partial = 0;
    let missed = 0;
    let countable = 0;
    let prevWorkSum = 0;
    let prevWorkCount = 0;
    let stories = 0;
    let storiesTarget = 0;
    let reels = 0;
    let reelsTarget = 0;
    let posts = 0;
    let workDoneTotal = 0;
    let workTargetTotal = 0;
    let pagesAbove80 = 0;
    let monthlyViewsSum = 0;
    let hasMonthlyViews = false;
    let monthlyReelsSum = 0;
    let gainedSum = 0;
    let hasGained = false;

    const perDay = last7Dates.map((date) => ({
      date,
      complete: 0,
      partial: 0,
      active: 0,
      countable: 0,
      stories: 0,
      reels: 0,
      posts: 0,
      workDone: 0,
      workTarget: 0,
    }));

    for (const p of filtered) {
      const s7 = p.last7Summary;
      if (s7) {
        complete += s7.daysComplete;
        partial += s7.daysPartial;
        missed += s7.daysMissed;
        countable += s7.countableDays;
        stories += s7.totalStories;
        storiesTarget += s7.totalStoriesTarget;
        reels += s7.totalReels;
        reelsTarget += s7.totalReelsTarget;
        posts += s7.totalPosts ?? 0;
        const pageScore = s7.avgWorkPct ?? s7.completionPct ?? -1;
        if (pageScore >= 80) {
          pagesAbove80++;
        }
        if (
          s7.prevAvgWorkPct !== null &&
          s7.prevAvgWorkPct !== undefined
        ) {
          prevWorkSum += s7.prevAvgWorkPct;
          prevWorkCount++;
        }
      }
      if (
        p.cycle?.cycleReelViews !== null &&
        p.cycle?.cycleReelViews !== undefined
      ) {
        monthlyViewsSum += p.cycle.cycleReelViews;
        hasMonthlyViews = true;
      }
      monthlyReelsSum +=
        p.cycle?.reelsPublishedInCycle ?? p.cycle?.totalReels ?? 0;
      if (
        p.cycle?.cycleViewsGained !== null &&
        p.cycle?.cycleViewsGained !== undefined
      ) {
        gainedSum += p.cycle.cycleViewsGained;
        hasGained = true;
      }

      (p.last7Days ?? []).forEach((d, idx) => {
        if (!perDay[idx]) return;
        perDay[idx].stories += d.stories_count;
        perDay[idx].reels += d.reels_count;
        perDay[idx].posts += d.posts_count ?? 0;
        if (d.status !== "incomplete") {
          perDay[idx].countable++;
          const done =
            Math.min(d.stories_count, d.story_min) +
            Math.min(d.reels_count, d.reel_min);
          const target = d.story_min + d.reel_min;
          perDay[idx].workDone += done;
          perDay[idx].workTarget += target;
          workDoneTotal += done;
          workTargetTotal += target;
          if (d.status === "complete") {
            perDay[idx].complete++;
            perDay[idx].active++;
          } else if (d.status === "partial") {
            perDay[idx].partial++;
            perDay[idx].active++;
          }
        }
      });
    }

    const rate7d =
      countable > 0 ? Math.round((complete / countable) * 1000) / 10 : null;
    const workRate7d =
      workTargetTotal > 0
        ? Math.round((workDoneTotal / workTargetTotal) * 1000) / 10
        : null;
    const prevAvgWork =
      prevWorkCount > 0
        ? Math.round((prevWorkSum / prevWorkCount) * 10) / 10
        : null;
    const wowDelta =
      workRate7d !== null && prevAvgWork !== null
        ? Math.round((workRate7d - prevAvgWork) * 10) / 10
        : null;

    return {
      rate7d,
      workRate7d,
      wowDelta,
      complete,
      partial,
      missed,
      countable,
      pagesAbove80,
      stories,
      storiesTarget,
      storiesPct:
        storiesTarget > 0 ? Math.round((stories / storiesTarget) * 100) : 0,
      reels,
      reelsTarget,
      reelsPct: reelsTarget > 0 ? Math.round((reels / reelsTarget) * 100) : 0,
      posts,
      monthlyViews: hasMonthlyViews ? monthlyViewsSum : null,
      monthlyReels: monthlyReelsSum,
      gainedViews: hasGained ? gainedSum : null,
      perDay,
    };
  }, [filtered, last7Dates]);

  const openDayInspector = async (page: PageRow, day: DayCellData) => {
    setSelectedCell({ page, day });
    setCellDetail(null);
    const res = await fetch(
      `/api/daily-tracker?date=${encodeURIComponent(day.date)}&detailPageId=${encodeURIComponent(page.id)}`,
      { cache: "no-store" }
    );
    const d = await res.json();
    setCellDetail({
      stories: d.stories || [],
      reels: d.reels || [],
      posts: d.posts || [],
    });
  };

  const handleExportCsv = () => {
    const headers = [
      "City Page",
      "Handle",
      "Handler",
      ...last7Dates.map((d) => `${d} (Exec %)`),
      "7-Day Execution %",
      "7-Day Strict Target %",
      "WoW Delta %",
      "7-Day Stories",
      "7-Day Reels",
      "7-Day Carousels & Posts",
      `Monthly Views (${cycleLabel})`,
    ];

    const rows = filtered.map((p) => {
      const workPct = p.last7Summary?.avgWorkPct ?? p.last7Summary?.completionPct;
      return [
        p.city_name,
        p.username ? `@${p.username}` : "",
        p.owner_label,
        ...(p.last7Days ?? []).map((d) =>
          d.work_pct !== null
            ? `${d.work_pct}% (${d.stories_count}S / ${d.reels_count}R${(d.posts_count ?? 0) > 0 ? ` / +${d.posts_count}` : ""})`
            : "Pending"
        ),
        workPct !== null && workPct !== undefined ? `${workPct}%` : "",
        p.last7Summary?.completionPct !== null &&
        p.last7Summary?.completionPct !== undefined
          ? `${p.last7Summary.completionPct}%`
          : "",
        p.last7Summary?.wowDeltaPct !== null &&
        p.last7Summary?.wowDeltaPct !== undefined
          ? `${p.last7Summary.wowDeltaPct >= 0 ? "+" : ""}${p.last7Summary.wowDeltaPct}%`
          : "",
        p.last7Summary?.totalStories ?? 0,
        p.last7Summary?.totalReels ?? 0,
        p.last7Summary?.totalPosts ?? 0,
        p.cycle?.cycleReelViews ?? "",
      ];
    });

    const summaryRow = [
      `Fleet Total (${filtered.length} pages)`,
      "",
      "",
      ...last7Dates.map((dk) => {
        const dayStat = fleet7d.perDay.find((x) => x.date === dk);
        return dayStat && dayStat.workTarget > 0
          ? `${Math.round((dayStat.workDone / dayStat.workTarget) * 100)}%`
          : "—";
      }),
      fleet7d.workRate7d !== null ? `${fleet7d.workRate7d}%` : "",
      fleet7d.rate7d !== null ? `${fleet7d.rate7d}%` : "",
      fleet7d.wowDelta !== null
        ? `${fleet7d.wowDelta >= 0 ? "+" : ""}${fleet7d.wowDelta}%`
        : "",
      fleet7d.stories,
      fleet7d.reels,
      fleet7d.posts,
      fleet7d.monthlyViews ?? "",
    ];

    downloadCsv({
      filename: `clubx-tracker-weekly-${last7Dates[0] || "week"}-to-${endDate || todayKey}.csv`,
      headers,
      rows,
      summaryRow,
      toastMessage: `Exported Weekly Tracking CSV (${last7Dates[0] || "7d"} to ${endDate || todayKey})`,
    });
  };

  const handleExportWeeklyPdf = async () => {
    setExportingPdf(true);
    await exportWeeklyFleetPdf({
      startDateKey: last7Dates[0] || "",
      endDateKey: endDate || todayKey,
      cycleLabel,
      last7Dates,
      fleetWorkPct: fleet7d.workRate7d ?? fleet7d.rate7d,
      totalStories: fleet7d.stories,
      totalReels: fleet7d.reels,
      totalPosts: fleet7d.posts,
      monthlyViews: fleet7d.monthlyViews,
      rows: filtered.map((p) => ({
        cityName: p.city_name,
        username: p.username,
        ownerLabel: p.owner_label,
        days: (p.last7Days ?? []).map((d) => ({
          date: d.date,
          storiesCount: d.stories_count,
          reelsCount: d.reels_count,
          postsCount: d.posts_count ?? 0,
          workPct: d.work_pct,
          status: d.status,
        })),
        weeklyWorkPct:
          p.last7Summary?.avgWorkPct ?? p.last7Summary?.completionPct ?? null,
        totalStories: p.last7Summary?.totalStories ?? 0,
        totalReels: p.last7Summary?.totalReels ?? 0,
        monthlyViews: p.cycle?.cycleReelViews ?? null,
      })),
    });
    setExportingPdf(false);
  };

  const weeklyBehindCount = filtered.filter(
    (p) =>
      (p.last7Summary?.daysMissed ?? 0) > 0 ||
      ((p.last7Summary?.avgWorkPct ?? p.last7Summary?.completionPct) !== null &&
        (p.last7Summary?.avgWorkPct ?? p.last7Summary?.completionPct) !== undefined &&
        (p.last7Summary?.avgWorkPct ?? p.last7Summary?.completionPct ?? 100) < 80)
  ).length;

  const handleCopyWeeklyBehind = async () => {
    const text = buildWeeklyBehindReport({
      startDateKey: last7Dates[0] || "",
      endDateKey: endDate || todayKey,
      fleetRatePct: fleet7d.rate7d,
      fleetWorkPct: fleet7d.workRate7d,
      rows: filtered.map((p) => ({
        city_name: p.city_name,
        username: p.username,
        owner_label: p.owner_label,
        completion_pct: p.last7Summary?.completionPct ?? null,
        work_pct: p.last7Summary?.avgWorkPct ?? null,
        days_complete: p.last7Summary?.daysComplete ?? 0,
        countable_days: p.last7Summary?.countableDays ?? 0,
        days_missed: p.last7Summary?.daysMissed ?? 0,
        total_stories: p.last7Summary?.totalStories ?? 0,
        total_reels: p.last7Summary?.totalReels ?? 0,
        total_posts: p.last7Summary?.totalPosts ?? 0,
      })),
    });
    const ok = await copyTextToClipboard(
      text,
      "Weekly Behind report copied to clipboard"
    );
    if (ok) {
      setCopiedBehind(true);
      setTimeout(() => setCopiedBehind(false), 2200);
    }
  };

  if (!pages) return <PageSkeleton />;

  const hasFilters =
    query.trim() !== "" ||
    ownerFilter !== "" ||
    perfFilter !== "all" ||
    selectedPageIds.length > 0;

  const rangeLabel =
    last7Dates.length >= 2
      ? `${last7Dates[0]} to ${last7Dates[last7Dates.length - 1]}`
      : todayKey;

  const shiftWeek = (deltaDays: number) => {
    const base = endDate || todayKey;
    const next = addDaysToDateKey(base, deltaDays);
    setEndDate(next >= todayKey ? "" : next);
  };

  return (
    <div className="space-y-4">
      {/* 1. Header + Week Navigation + View Switcher + Actions (unified 64px top navbar) */}
      <PageHeaderBar
        title="Weekly Tracking"
        badges={
          <span className="text-xs font-medium text-fg-muted tabular-nums">
            ({rangeLabel}
            {fleet7d.wowDelta !== null && (
              <>
                {" · "}
                <span
                  className={
                    fleet7d.wowDelta > 0
                      ? "text-success"
                      : fleet7d.wowDelta < 0
                        ? "text-danger"
                        : "text-fg-muted"
                  }
                >
                  {fleet7d.wowDelta >= 0 ? "+" : ""}
                  {fleet7d.wowDelta}% vs prior week
                </span>
              </>
            )}
            )
          </span>
        }
        subtitle={
          <>
            7-Day Compliance:{" "}
            <span className="font-medium text-fg">
              {pages.length} {pages.length === 1 ? "Page" : "Pages"}
            </span>
            <span className="mx-1.5 text-fg-subtle">&middot;</span>
            Click any day cell to inspect stories &amp; reels
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {/* 1. Unified Seamless Week Stepper (exact h-8) */}
            <div className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => shiftWeek(-7)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                title="Previous 7 days"
                aria-label="Previous week"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <button
                type="button"
                disabled={isCurrentWeek}
                onClick={() => setEndDate("")}
                className="inline-flex h-7 items-center rounded-md px-2.5 text-xs font-semibold text-fg transition-colors duration-150 hover:bg-surface-3 hover:text-primary-light disabled:hover:bg-transparent disabled:text-fg-muted whitespace-nowrap"
              >
                {isCurrentWeek ? "Current Week" : "This Week"}
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <button
                type="button"
                disabled={isCurrentWeek}
                onClick={() => shiftWeek(7)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-35"
                title="Next 7 days"
                aria-label="Next week"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* 2. View Switcher (exact h-8) */}
            <div className="seg-group inline-flex h-8 items-center gap-0.5 rounded-lg p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("matrix")}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 font-semibold whitespace-nowrap ${
                  viewMode === "matrix" ? "seg-item-active" : "seg-item"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Matrix
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 font-semibold whitespace-nowrap ${
                  viewMode === "grid" ? "seg-item-active" : "seg-item"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Cards
              </button>
            </div>

            {/* 3. Unified Utility + Export Controls (Copy Behind | PDF — exact h-8) */}
            <div className="inline-flex h-8 items-center divide-x divide-border overflow-hidden rounded-lg border border-border-strong bg-surface-2 text-xs">
              <button
                type="button"
                onClick={handleCopyWeeklyBehind}
                title="Copy WhatsApp / Slack follow-up list for pages below 80% or with missed days"
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
              >
                {copiedBehind ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-success" />
                    <span className="text-success">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-primary-light" />
                    <span>Copy Behind</span>
                    {weeklyBehindCount > 0 && (
                      <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-warning-soft px-1 text-[10px] font-bold tabular-nums text-warning">
                        {weeklyBehindCount}
                      </span>
                    )}
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportWeeklyPdf}
                title="Download Dark-Theme Landscape Weekly Matrix PDF"
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown
                  className={`h-3.5 w-3.5 text-primary-light ${exportingPdf ? "animate-pulse" : ""}`}
                />
                <span>{exportingPdf ? "PDF..." : "PDF"}</span>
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
          </div>
        }
      />

      {/* 2. Compact 5-Card Weekly Fleet KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard
          label="Weekly Execution"
          value={formatPct(fleet7d.workRate7d ?? fleet7d.rate7d)}
          badge={
            fleet7d.wowDelta !== null && fleet7d.wowDelta !== 0
              ? `${fleet7d.wowDelta > 0 ? "+" : ""}${fleet7d.wowDelta}%`
              : undefined
          }
          subtext={`${fleet7d.complete} full · ${fleet7d.partial} partial · ${fleet7d.missed} missed (${fleet7d.countable}d)`}
          tone="accent"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Strong Pages (≥80%)"
          value={`${fleet7d.pagesAbove80}/${filtered.length}`}
          subtext="Hit ≥80% across this 7d window"
          tone="success"
        />
        <MetricCard
          label="Weekly Stories"
          value={formatNumber(fleet7d.stories)}
          badge={`${fleet7d.storiesPct}%`}
          subtext={`Target ${formatNumber(fleet7d.storiesTarget)} across 7d`}
          tone="accent"
          icon={<Images className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Weekly Reels"
          value={formatNumber(fleet7d.reels)}
          badge={`${fleet7d.reelsPct}%`}
          subtext={`Target ${formatNumber(fleet7d.reelsTarget)} across 7d`}
          tone="accent"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Monthly Views"
          value={formatCompact(fleet7d.monthlyViews)}
          badge={cycleLabel}
          subtext={
            fleet7d.monthlyViews !== null
              ? `${formatNumber(fleet7d.monthlyReels)} reels published in ${cycleLabel}`
              : "Awaiting reel insights"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Clean Single-Row Filter & Sort Toolbar */}
      {(() => {
        const strongCount = pages.filter(
          (p) => (p.last7Summary?.completionPct ?? -1) >= 80
        ).length;
        const below80Count = pages.filter(
          (p) =>
            p.last7Summary?.completionPct !== null &&
            p.last7Summary?.completionPct !== undefined &&
            p.last7Summary.completionPct < 80
        ).length;
        const missedCount = pages.filter(
          (p) => (p.last7Summary?.daysMissed ?? 0) > 0
        ).length;
        const errorsCount = pages.filter((p) => p.status === "error").length;

        const isErrorFilter = perfFilter === "errors";
        const extraFilterCount =
          selectedPageIds.length +
          (ownerFilter ? 1 : 0) +
          (isErrorFilter ? 1 : 0);

        return (
          <div className="card-panel px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Search */}
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search page, @handle, or owner..."
                  className="input-dark w-full rounded-lg py-1.5 pl-8 pr-7 text-xs"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle transition-colors hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Compact 4-State Segmented Performance Control */}
              <div className="seg-group inline-flex items-center text-[11.5px]">
                {(
                  [
                    { id: "all" as const, label: "All", count: pages.length },
                    { id: "strong" as const, label: "≥80%", count: strongCount },
                    { id: "below80" as const, label: "<80%", count: below80Count },
                    { id: "missed7d" as const, label: "Missed", count: missedCount },
                  ]
                ).map((tab) => {
                  const active = perfFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPerfFilter(tab.id)}
                      className={`inline-flex items-center gap-1 rounded-[7px] px-2.5 py-1 font-medium whitespace-nowrap ${
                        active ? "seg-item-active" : "seg-item"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="text-[10.5px] tabular-nums opacity-75">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Unified Filter Popover (Pages, Owner, Account Errors) */}
              <div className="relative" ref={pickerRef}>
                <button
                  type="button"
                  onClick={() => setPickerOpen((o) => !o)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                    extraFilterCount > 0
                      ? "border border-primary-border bg-primary-soft text-primary-light hover:bg-surface-3"
                      : "btn-secondary-dark"
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  <span>Filter</span>
                  {extraFilterCount > 0 && (
                    <span className="rounded bg-primary px-1.5 py-0.2 text-[10px] font-bold tabular-nums text-on-accent">
                      {extraFilterCount}
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </button>

                {pickerOpen && (
                  <div className="popover-surface absolute right-0 z-30 mt-1.5 w-72 rounded-xl p-3 space-y-3">
                    {/* Account Health */}
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                        Account Health
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPerfFilter(isErrorFilter ? "all" : "errors")
                        }
                        className={`w-full rounded-md px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors ${
                          isErrorFilter ? "chip-filter-active" : "chip-filter"
                        }`}
                      >
                        Account Errors Only ({errorsCount})
                      </button>
                    </div>

                    {/* Owner / Handler */}
                    {owners.length > 0 && (
                      <div className="space-y-1.5 border-t border-border pt-2.5">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                          Owner / Handler
                        </div>
                        <select
                          value={ownerFilter}
                          onChange={(e) => setOwnerFilter(e.target.value)}
                          className="input-dark w-full rounded-lg px-2.5 py-1.5 text-xs font-medium"
                        >
                          <option value="">All Owners ({owners.length})</option>
                          {owners.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Specific Pages Checklist */}
                    <div className="space-y-1.5 border-t border-border pt-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                          Pages ({pages.length})
                        </span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedPageIds(pickerCandidates.map((p) => p.id))
                            }
                            className="font-medium text-primary-light hover:underline"
                          >
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedPageIds([])}
                            className="text-fg-muted hover:text-fg"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      {pages.length > 5 && (
                        <input
                          type="text"
                          value={pickerSearch}
                          onChange={(e) => setPickerSearch(e.target.value)}
                          placeholder="Find pages..."
                          className="input-dark w-full rounded-md px-2.5 py-1 text-xs"
                        />
                      )}
                      <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5">
                        {pickerCandidates.map((p) => {
                          const checked = selectedPageIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className={`flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-xs transition-colors duration-150 ${
                                checked
                                  ? "bg-primary-soft text-fg"
                                  : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePageSelection(p.id)}
                                  className="h-3.5 w-3.5 rounded border-border-strong accent-primary"
                                />
                                <span className="truncate font-medium">
                                  {p.city_name}
                                </span>
                              </span>
                              <span className="text-[10.5px] tabular-nums text-fg-subtle">
                                {formatPct(p.last7Summary?.completionPct)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {hasFilters && (
                      <div className="border-t border-border pt-2 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setQuery("");
                            setOwnerFilter("");
                            setPerfFilter("all");
                            setSelectedPageIds([]);
                            setPickerOpen(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-primary-light hover:bg-primary-soft"
                        >
                          <X className="h-3 w-3" /> Reset all
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Sort */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                aria-label="Sort weekly tracking"
                className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="rate7d">Sort: Weekly Rate</option>
                <option value="avgWork7d">Sort: Avg Daily Work %</option>
                <option value="stories7d">Sort: Weekly Stories</option>
                <option value="views">Sort: Monthly Views</option>
                <option value="city">Sort: Page A–Z</option>
              </select>

              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setOwnerFilter("");
                    setPerfFilter("all");
                    setSelectedPageIds([]);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-primary-light transition-colors duration-150 hover:bg-primary-soft hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" /> Reset
                </button>
              )}
            </div>

            {/* Active sub-filter chips strip (only visible when secondary filters are applied) */}
            {(selectedPageIds.length > 0 || ownerFilter || isErrorFilter) && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                {isErrorFilter && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-danger-border bg-danger-soft px-2 py-0.5 text-[11px] font-medium text-danger">
                    Account Errors
                    <button
                      type="button"
                      onClick={() => setPerfFilter("all")}
                      className="hover:text-fg"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {ownerFilter && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light">
                    Owner: {ownerFilter}
                    <button
                      type="button"
                      onClick={() => setOwnerFilter("")}
                      className="hover:text-fg"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {selectedPageIds.map((pid) => {
                  const row = pages.find((p) => p.id === pid);
                  if (!row) return null;
                  return (
                    <span
                      key={pid}
                      className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light"
                    >
                      {row.city_name}
                      <button
                        type="button"
                        onClick={() => togglePageSelection(pid)}
                        className="hover:text-fg"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* 4. Weekly Tracking Matrix OR Weekly Cards Grid */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<CalendarRange className="h-4 w-4" />}
          title="No pages match your filter"
          description="Reset your search, owner, or performance filters to view weekly tracking."
        />
      ) : viewMode === "matrix" ? (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] table-fixed border-collapse text-left text-xs">
              <colgroup>
                <col className="w-[16%]" />
                {last7Dates.map((d) => (
                  <col key={d} className="w-[8.4%]" />
                ))}
                <col className="w-[11.2%]" />
                <col className="w-[9.5%]" />
                <col className="w-[4.5%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="border-r border-border px-3.5 py-3 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("city")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Instagram Page
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  {last7Dates.map((dk, idx) => {
                    const isToday = dk === todayKey;
                    const isLastDay = idx === last7Dates.length - 1;
                    const hdr = formatShortHeader(dk, isToday);
                    return (
                      <th
                        key={dk}
                        className={`px-1.5 py-2.5 text-center ${
                          isLastDay ? "border-r border-border" : ""
                        } ${
                          isToday
                            ? "glow-border glow-3 border-t-2 border-t-primary bg-primary-soft"
                            : ""
                        }`}
                      >
                        <div
                          className={`mx-auto inline-flex flex-col items-center rounded-md px-2 py-0.5 ${
                            isToday ? "text-primary-light" : ""
                          }`}
                        >
                          <span className="leading-tight">{hdr.top}</span>
                          <span className="text-[9.5px] font-medium tabular-nums opacity-75">
                            {hdr.bottom}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                  <th className="border-r border-border px-3 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("rate7d")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Weekly Score
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("views")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Views (Mo)
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-1.5 py-3 text-center">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {filtered.map((p) => {
                  const s7 = p.last7Summary;
                  return (
                    <tr
                      key={p.id}
                      className={`border-l-[3px] transition-colors duration-150 hover:bg-surface-3 ${rowRailClass(s7?.completionPct ?? null)}`}
                    >
                      {/* Page identity */}
                      <td className="border-r border-border px-3.5 py-3">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Link
                            href={`/pages/${p.id}${!isCurrentWeek && endDate ? `?endDate=${encodeURIComponent(endDate)}` : ""}`}
                            className="truncate font-semibold text-fg transition-colors duration-150 hover:text-primary-light"
                          >
                            {p.city_name}
                          </Link>
                          {p.status !== "active" && (
                            <PageStatusChip status={p.status} />
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[10.5px] text-fg-muted">
                          {p.username ? `@${p.username}` : "Unconnected"}
                          {p.owner_label ? ` · ${p.owner_label}` : ""}
                        </div>
                      </td>

                      {/* 7 Spaced, Calm Weekly Day Tiles */}
                      {(p.last7Days ?? []).map((day, idx) => {
                        const dayPostsCount = day.posts_count ?? 0;
                        const isEmpty =
                          day.work_pct === null &&
                          day.stories_count === 0 &&
                          day.reels_count === 0 &&
                          dayPostsCount === 0;
                        const cls = cellTheme(day.status, isEmpty, day.is_today);
                        const isLastDay = idx === (p.last7Days?.length ?? 0) - 1;
                        const postsLabel = formatPostsCarouselsSummary(
                          day.carousels_count ?? 0,
                          day.single_posts_count ?? 0
                        );
                        const dayMediaLinks = [
                          ...(day.reels ?? []),
                          ...(day.posts ?? []),
                        ];
                        return (
                          <td
                            key={day.date}
                            className={`px-1.5 py-2.5 align-middle ${
                              isLastDay ? "border-r border-border" : ""
                            }`}
                          >
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => openDayInspector(p, day)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  openDayInspector(p, day);
                                }
                              }}
                              title={`${p.city_name} (${day.date}): ${day.stories_count}/${day.story_min} Stories, ${day.reels_count}/${day.reel_min} Reels${postsLabel ? `, ${postsLabel}` : ""} — ${day.status.toUpperCase()}`}
                              className={`flex min-h-[78px] w-full cursor-pointer flex-col items-center justify-center rounded-lg border px-1.5 py-2 text-center transition-all duration-150 ${cls.card}`}
                            >
                              <span
                                className={`font-display text-[12.5px] font-bold tabular-nums leading-none ${cls.pct}`}
                              >
                                {day.work_pct !== null ? `${day.work_pct}%` : "—"}
                              </span>
                              <span
                                className={`mt-1 text-[9.5px] font-medium tabular-nums leading-tight whitespace-nowrap ${cls.sub}`}
                              >
                                {day.stories_count}{" "}
                                {day.stories_count === 1 ? "Story" : "Stories"}
                              </span>
                              <span
                                className={`text-[9.5px] font-medium tabular-nums leading-tight whitespace-nowrap ${cls.sub}`}
                              >
                                {day.reels_count}{" "}
                                {day.reels_count === 1 ? "Reel" : "Reels"}
                              </span>
                              {postsLabel && (
                                <span className="mt-0.5 text-[9px] font-semibold tabular-nums leading-tight text-info whitespace-nowrap">
                                  +{postsLabel}
                                </span>
                              )}
                              <ReelLinkPills
                                reels={dayMediaLinks}
                                variant="micro"
                                timezone={timezone}
                              />
                            </div>
                          </td>
                        );
                      })}

                      {/* Weekly Score + WoW Delta */}
                      <td className="border-r border-border px-3 py-3 text-right tabular-nums">
                        <div className="flex items-center justify-end gap-1">
                          <span
                            className={`font-display text-[13px] font-bold tabular-nums ${
                              (s7?.avgWorkPct ?? 0) >= 80
                                ? "text-success"
                                : (s7?.avgWorkPct ?? 0) > 0
                                  ? "text-warning"
                                  : "text-danger"
                            }`}
                          >
                            {s7?.avgWorkPct !== null &&
                            s7?.avgWorkPct !== undefined
                              ? `${s7.avgWorkPct}%`
                              : formatPct(s7?.completionPct)}
                          </span>
                          {s7?.wowWorkDeltaPct !== null &&
                            s7?.wowWorkDeltaPct !== undefined &&
                            s7.wowWorkDeltaPct !== 0 && (
                              <span
                                title={`vs prior 7 days (${s7.prevAvgWorkPct ?? 0}%)`}
                                className={`inline-flex items-center text-[10px] font-semibold tabular-nums ${
                                  s7.wowWorkDeltaPct > 0
                                    ? "text-success"
                                    : "text-danger"
                                }`}
                              >
                                {s7.wowWorkDeltaPct > 0 ? "↑" : "↓"}
                                {Math.abs(Math.round(s7.wowWorkDeltaPct))}%
                              </span>
                            )}
                        </div>
                        <div className="mt-1 text-[10px] leading-tight tabular-nums text-fg-muted">
                          <div>
                            {s7?.daysComplete ?? 0}/{s7?.countableDays ?? 0} full
                            {(s7?.daysPartial ?? 0) > 0
                              ? ` · ${s7?.daysPartial} partial`
                              : ""}
                          </div>
                          <div className="whitespace-nowrap">
                            {s7?.totalStories ?? 0} Stories · {s7?.totalReels ?? 0} Reels
                          </div>
                        </div>
                        {(s7?.totalPosts ?? 0) > 0 && (
                          <div className="mt-0.5 text-[10px] font-medium tabular-nums text-info whitespace-nowrap">
                            +{formatPostsCarouselsSummary(s7?.totalCarousels ?? 0, s7?.totalSinglePosts ?? 0)}
                          </div>
                        )}
                      </td>

                      {/* Monthly Views */}
                      <td className="border-r border-border px-2.5 py-3 text-right tabular-nums">
                        <div className="font-bold tabular-nums text-fg">
                          {formatCompact(p.cycle?.cycleReelViews)}
                        </div>
                        {p.cycle?.monthlyViewsTarget ? (
                          <div className="mt-1 truncate text-[10px] font-semibold tabular-nums text-primary-light">
                            {formatPct(p.cycle.targetProgressPct)} goal
                          </div>
                        ) : (
                          <div className="mt-1 truncate text-[10px] tabular-nums text-fg-subtle">
                            {p.cycle?.reelsPublishedInCycle ??
                              p.cycle?.totalReels ??
                              0}{" "}
                            reels
                          </div>
                        )}
                      </td>

                      {/* Detail link */}
                      <td className="px-1.5 py-3 text-center">
                        <Link
                          href={`/pages/${p.id}${!isCurrentWeek && endDate ? `?endDate=${encodeURIComponent(endDate)}` : ""}`}
                          title={`Open ${p.city_name} Weekly Report`}
                          className="btn-secondary-dark inline-flex h-7 w-7 items-center justify-center rounded-md"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {/* Aligned Daily Fleet Totals Footer */}
              <tfoot className="border-t-2 border-border-strong bg-surface-2 font-bold text-fg">
                <tr>
                  <td className="border-r border-border px-3.5 py-2.5 text-xs">
                    Fleet Daily Rate ({filtered.length})
                  </td>
                  {fleet7d.perDay.map((d, idx) => {
                    const dayWorkPct =
                      d.workTarget > 0
                        ? Math.round((d.workDone / d.workTarget) * 100)
                        : null;
                    const isLastDay = idx === fleet7d.perDay.length - 1;
                    const pctColor =
                      dayWorkPct === null
                        ? "text-fg-subtle"
                        : dayWorkPct >= 80
                          ? "text-success"
                          : dayWorkPct > 0
                            ? "text-warning"
                            : "text-danger";
                    return (
                      <td
                        key={d.date}
                        title={`${d.date}: ${d.workDone}/${d.workTarget} tasks done (${dayWorkPct ?? 0}%) · ${d.complete} full, ${d.partial} partial, ${d.countable - d.active} missed · ${d.stories} Stories, ${d.reels} Reels${d.posts > 0 ? `, +${d.posts} Posts` : ""}`}
                        className={`px-1.5 py-2.5 text-center tabular-nums ${
                          isLastDay ? "border-r border-border" : ""
                        }`}
                      >
                        <div className={`text-[11.5px] font-bold ${pctColor}`}>
                          {dayWorkPct !== null ? `${dayWorkPct}%` : "—"}
                        </div>
                        <div className="text-[9.5px] font-medium text-fg-muted whitespace-nowrap">
                          {d.stories}S · {d.reels}R
                        </div>
                        <div className="text-[9px] font-normal text-fg-subtle whitespace-nowrap">
                          {d.active}/{d.countable} active
                        </div>
                      </td>
                    );
                  })}
                  <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                    <div
                      className={`text-[12px] font-bold ${
                        (fleet7d.workRate7d ?? 0) >= 80
                          ? "text-success"
                          : (fleet7d.workRate7d ?? 0) > 0
                            ? "text-warning"
                            : "text-danger"
                      }`}
                    >
                      {formatPct(fleet7d.workRate7d ?? fleet7d.rate7d)}
                    </div>
                    <div className="text-[9.5px] font-medium text-fg-muted whitespace-nowrap">
                      {formatNumber(fleet7d.stories)} Stories · {formatNumber(fleet7d.reels)} Reels
                    </div>
                  </td>
                  <td className="border-r border-border px-2.5 py-2.5 text-right tabular-nums">
                    <div className="text-[12px] font-bold text-fg">
                      {formatCompact(fleet7d.monthlyViews)}
                    </div>
                    <div className="text-[9.5px] font-medium text-fg-muted">
                      {cycleLabel}
                    </div>
                  </td>
                  <td className="px-1.5 py-2 text-center text-[10px] font-semibold text-fg-subtle">
                    7d
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : (
        /* VIEW 2: Weekly Cards Grid */
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((p) => {
            const s7 = p.last7Summary;
            return (
              <div
                key={p.id}
                className={`card-surface border-l-[3px] flex flex-col justify-between p-4 transition-all duration-150 hover:border-border-strong ${rowRailClass(s7?.completionPct ?? null)}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/pages/${p.id}`}
                          className="truncate font-display text-sm font-bold text-fg transition-colors duration-150 hover:text-primary-light"
                        >
                          {p.city_name}
                        </Link>
                        {p.status !== "active" && (
                          <PageStatusChip status={p.status} />
                        )}
                      </div>
                      <p className="truncate text-[11px] text-fg-muted">
                        {p.username ? `@${p.username}` : "Unconnected"}
                        {p.owner_label ? ` · ${p.owner_label}` : ""} ·{" "}
                        {formatRelativeTime(p.last_sync_at)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="flex items-center justify-end gap-1">
                        <span className="font-display text-sm font-bold tabular-nums text-primary-light">
                          {s7?.avgWorkPct !== null &&
                          s7?.avgWorkPct !== undefined
                            ? `${s7.avgWorkPct}%`
                            : formatPct(s7?.completionPct)}
                        </span>
                        {s7?.wowWorkDeltaPct !== null &&
                          s7?.wowWorkDeltaPct !== undefined &&
                          s7.wowWorkDeltaPct !== 0 && (
                            <span
                              className={`text-[10px] font-bold tabular-nums ${
                                s7.wowWorkDeltaPct > 0
                                  ? "text-success"
                                  : "text-danger"
                              }`}
                            >
                              {s7.wowWorkDeltaPct > 0 ? "↑" : "↓"}
                              {Math.abs(Math.round(s7.wowWorkDeltaPct))}%
                            </span>
                          )}
                      </div>
                      <div className="text-[10px] font-medium tabular-nums text-fg-subtle">
                        {s7?.daysComplete ?? 0}/{s7?.countableDays ?? 0}d full ·{" "}
                        {s7?.daysPartial ?? 0} partial
                      </div>
                    </div>
                  </div>

                  {/* 7-day breakdown tiles */}
                  <div className="mt-3 grid grid-cols-7 gap-1">
                    {(p.last7Days ?? []).map((day) => {
                      const isEmpty =
                        day.work_pct === null &&
                        day.stories_count === 0 &&
                        day.reels_count === 0;
                      const cls = cellTheme(day.status, isEmpty, day.is_today);
                      const hdr = formatShortHeader(day.date, day.is_today);
                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() => openDayInspector(p, day)}
                          title={`${day.date}: ${day.stories_count}/${day.story_min} Stories, ${day.reels_count}/${day.reel_min} Reels${(day.posts_count ?? 0) > 0 ? `, ${formatPostsCarouselsSummary(day.carousels_count ?? 0, day.single_posts_count ?? 0)}` : ""}`}
                          className={`flex flex-col items-center rounded-md border py-1.5 px-0.5 text-center transition-all duration-150 ${cls.card}`}
                        >
                          <span className="text-[9px] font-semibold uppercase text-fg-muted">
                            {day.is_today ? "Today" : hdr.top}
                          </span>
                          <span
                            className={`mt-0.5 text-[11px] font-bold tabular-nums ${cls.pct}`}
                          >
                            {day.work_pct !== null ? `${day.work_pct}%` : "—"}
                          </span>
                          <span className={`text-[8px] leading-tight tabular-nums ${cls.sub}`}>
                            {day.stories_count} Stories
                          </span>
                          <span className={`text-[8px] leading-tight tabular-nums ${cls.sub}`}>
                            {day.reels_count} {day.reels_count === 1 ? "Reel" : "Reels"}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <ProgressBar
                      label="7d Stories"
                      current={s7?.totalStories ?? 0}
                      target={s7?.totalStoriesTarget ?? 0}
                    />
                    <ProgressBar
                      label="7d Reels"
                      current={s7?.totalReels ?? 0}
                      target={s7?.totalReelsTarget ?? 0}
                    />
                  </div>
                </div>

                <div className="mt-3.5 flex items-center justify-between border-t border-border pt-2.5 text-[11.5px]">
                  <div>
                    <span className="text-fg-muted">Monthly views: </span>
                    <strong className="tabular-nums text-fg">
                      {formatCompact(p.cycle?.cycleReelViews)}
                    </strong>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/history/report/${p.id}`}
                      className="inline-flex items-center gap-1 font-medium text-fg-muted transition-colors duration-150 hover:text-primary-light"
                    >
                      <FileBarChart2 className="h-3 w-3" />
                      Report
                    </Link>
                    <Link
                      href={`/pages/${p.id}`}
                      className="inline-flex items-center gap-0.5 font-semibold text-primary-light transition-colors duration-150 hover:text-fg"
                    >
                      Details <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Day Story & Reel Inspector Drawer */}
      <ModalDrawer
        open={Boolean(selectedCell)}
        onClose={() => setSelectedCell(null)}
        title={
          selectedCell
            ? `${selectedCell.page.city_name} — ${selectedCell.day.date}`
            : ""
        }
        subtitle={
          selectedCell
            ? `Daily Work: ${selectedCell.day.work_pct !== null ? `${selectedCell.day.work_pct}%` : "Incomplete"} · ${selectedCell.day.stories_count}/${selectedCell.day.story_min} Stories · ${selectedCell.day.reels_count}/${selectedCell.day.reel_min} Reels${(selectedCell.day.posts_count ?? 0) > 0 ? ` · ${formatPostsCarouselsSummary(selectedCell.day.carousels_count ?? 0, selectedCell.day.single_posts_count ?? 0)}` : ""}`
            : undefined
        }
      >
        {!cellDetail ? (
          <div className="py-10 text-center text-xs text-fg-muted">
            Loading captured stories &amp; reels...
          </div>
        ) : (
          <div className="space-y-5">
            {selectedCell && (
              <div className="glow-border glow-1 flex items-center justify-between rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs">
                <div>
                  <span className="font-semibold text-fg capitalize">
                    Status: {selectedCell.day.status}
                  </span>
                  <div className="text-[11px] text-fg-muted">
                    Weekly score:{" "}
                    {formatPct(selectedCell.page.last7Summary?.completionPct)} ·
                    Monthly views:{" "}
                    {formatCompact(selectedCell.page.cycle?.cycleReelViews)}
                  </div>
                </div>
                <Link
                  href={`/pages/${selectedCell.page.id}${!isCurrentWeek && endDate ? `?endDate=${encodeURIComponent(endDate)}` : ""}`}
                  className="rounded-md border border-primary bg-primary-strong px-2.5 py-1 text-[11px] font-semibold text-on-accent transition-colors duration-150 hover:bg-primary"
                >
                  Weekly Report &rarr;
                </Link>
              </div>
            )}

            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Reels Posted ({cellDetail.reels.length})
              </h3>
              {cellDetail.reels.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-3.5 text-center text-xs text-fg-muted">
                  No reels published on this date.
                </div>
              ) : (
                <div className="space-y-2">
                  {cellDetail.reels.map((r, idx) => (
                    <div
                      key={r.id}
                      className="glow-border glow-1 rounded-lg border border-border bg-surface p-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 text-[10px] font-bold text-primary-light">
                            Reel #{idx + 1}
                          </span>
                          <span className="font-semibold text-fg">
                            {formatDateTimeShort(r.posted_at, timezone)}
                          </span>
                        </div>
                        {r.permalink && (
                          <div className="flex items-center gap-1.5">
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
                        )}
                      </div>
                      <p className="text-fg-muted">{r.caption || "(No caption)"}</p>
                      <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[11px] tabular-nums text-fg-muted">
                        <span>
                          Views: <strong className="text-fg">{formatNumber(r.views)}</strong>
                        </span>
                        <span>
                          Reach: <strong className="text-fg">{formatNumber(r.reach)}</strong>
                        </span>
                        <span>
                          Likes: <strong className="text-fg">{formatNumber(r.likes)}</strong>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Posts & Carousels Posted (Optional / Tracked Separately) */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Carousels &amp; Posts Published ({cellDetail.posts.length})
              </h3>
              {cellDetail.posts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-3.5 text-center text-xs text-fg-muted">
                  No Carousels or Photo Posts published on this date.
                </div>
              ) : (
                <div className="space-y-2">
                  {cellDetail.posts.map((post, idx) => {
                    const kindLabel = getContentKindLabel(
                      post.content_kind ?? "post"
                    );
                    return (
                      <div
                        key={post.id}
                        className="glow-border glow-1 rounded-lg border border-border bg-surface p-3 text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded border border-info-border bg-info-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                              {kindLabel} #{idx + 1}
                            </span>
                            <span className="font-semibold text-fg">
                              {formatDateTimeShort(post.posted_at, timezone)}
                            </span>
                          </div>
                          {post.permalink && (
                            <div className="flex items-center gap-1.5">
                              <a
                                href={post.permalink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-info-border bg-info-soft px-2 py-0.5 font-mono text-[10.5px] font-semibold text-info transition-colors duration-150 hover:border-info hover:text-fg"
                              >
                                {kindLabel} /{extractReelShortCode(post.permalink, post.id)}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                              <CopyLinkButton url={post.permalink} />
                            </div>
                          )}
                        </div>
                        <p className="text-fg-muted">
                          {post.caption || "(No caption)"}
                        </p>
                        <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[11px] tabular-nums text-fg-muted">
                          <span>
                            Views:{" "}
                            <strong className="text-fg">
                              {formatNumber(post.views)}
                            </strong>
                          </span>
                          <span>
                            Reach:{" "}
                            <strong className="text-fg">
                              {formatNumber(post.reach)}
                            </strong>
                          </span>
                          <span>
                            Likes:{" "}
                            <strong className="text-fg">
                              {formatNumber(post.likes)}
                            </strong>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Story Timeline ({cellDetail.stories.length} archived)
              </h3>
              {cellDetail.stories.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-3.5 text-center text-xs text-fg-muted">
                  No stories recorded on this date.
                </div>
              ) : (
                <div className="glow-border glow-1 divide-y divide-border rounded-lg border border-border bg-surface">
                  {cellDetail.stories.map((s, idx) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-primary-border bg-primary-soft text-[10px] font-bold tabular-nums text-primary-light">
                          {idx + 1}
                        </span>
                        <span className="truncate font-mono text-[11px] text-fg">
                          {s.id}
                        </span>
                      </div>
                      <span className="shrink-0 tabular-nums text-[11px] text-fg-muted">
                        {formatDateTimeShort(s.posted_at, timezone)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ModalDrawer>
    </div>
  );
}
