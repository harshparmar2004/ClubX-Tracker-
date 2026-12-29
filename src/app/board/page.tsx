"use client";

import {
  AlertCircle,
  ArrowUpDown,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Film,
  Filter,
  Flame,
  History,
  Images,
  Layers,
  Lock,
  LogIn,
  Medal,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  TrendingUp,
  Trophy,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "@/components/ui/BrandMark";
import { MetricCard } from "@/components/ui/MetricCard";
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientCache,
} from "@/lib/cache/client-cache";
import type { ContentKind, DailyStatus } from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatDateTimeShort,
  formatNumber,
  formatPct,
  formatRelativeTime,
} from "@/lib/format";
import type {
  DailyLevelInfo,
  MonthlyLevelInfo,
} from "@/lib/metrics/levels";
import { getContentKindLabel } from "@/lib/metrics/media";
import { addDaysToDateKey, formatHourLabel12h } from "@/lib/metrics/timezone";

interface PublicContentLink {
  id: string;
  permalink: string | null;
  content_kind: ContentKind;
  posted_at: string;
  views: number | null;
}

interface PublicLiveRow {
  rank: number;
  page_key: string;
  city_name: string;
  owner_label: string;
  username: string | null;
  stories_count: number;
  story_min: number;
  stories_done: boolean;
  reels_count: number;
  reel_min: number;
  reels_done: boolean;
  carousels_count: number;
  single_posts_count: number;
  posts_count: number;
  status: DailyStatus;
  daily_work_pct: number;
  level: DailyLevelInfo;
  content_links: PublicContentLink[];
  recent_7d: Array<{ date: string; status: DailyStatus | null }>;
  days_7d_met: number;
  days_7d_countable: number;
  monthly_views: number | null;
  monthly_reels: number;
  monthly_compliance_pct: number | null;
  monthly_days_met: number;
  monthly_countable_days: number;
  last_sync_at: string | null;
}

interface PublicLiveBoardData {
  dateKey: string;
  todayKey: string;
  isToday: boolean;
  timezone: string;
  dailyCutoffHour: number;
  managerReviewTime: string;
  defaultStoryMin: number;
  defaultReelMin: number;
  cycle: {
    label: string;
    year: number;
    month: number;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
  };
  dayWindow: {
    phase?: "open" | "auto_refresh" | "closed";
    inAutoRefreshWindow?: boolean;
    cutoffPassed: boolean;
    msUntilAutoRefresh?: number;
    msUntilDeadline: number;
    autoRefreshStartIso?: string;
    deadlineIso?: string;
  };
  lastSyncedAt: string | null;
  summary: {
    totalPages: number;
    completedCount: number;
    storiesPosted: number;
    storiesTarget: number;
    reelsPosted: number;
    reelsTarget: number;
    postsTotal: number;
    avgDailyPct: number;
    levelCounts: {
      level4: number;
      level3: number;
      level2: number;
      level1: number;
    };
  };
  rows: PublicLiveRow[];
}

interface PublicMonthlyLeaderboardRow {
  rank: number;
  page_key: string;
  city_name: string;
  owner_label: string;
  username: string | null;
  complete_days: number;
  partial_days: number;
  missed_days: number;
  incomplete_days: number;
  countable_days: number;
  compliance_rate: number | null;
  stories_shared: number;
  reels_published: number;
  carousels_published: number;
  single_posts_published: number;
  posts_published: number;
  monthly_views: number | null;
  followers_gained: number | null;
  level: MonthlyLevelInfo;
}

interface PublicDailyLogRow {
  id: string;
  date: string;
  page_key: string;
  city_name: string;
  owner_label: string;
  username: string | null;
  stories_count: number;
  story_min: number;
  reels_count: number;
  reel_min: number;
  posts_count: number;
  status: DailyStatus;
  daily_work_pct: number;
  content_links: PublicContentLink[];
}

interface PublicHistoryData {
  todayKey: string;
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
  calendarDates: string[];
  availableYears: number[];
  summary: {
    totalPages: number;
    fleetCompliancePct: number | null;
    totalCompleteDays: number;
    totalCountableDays: number;
    totalStories: number;
    totalReels: number;
    totalPosts: number;
    totalViews: number | null;
    championsCount: number;
  };
  leaderboard: PublicMonthlyLeaderboardRow[];
  logs: PublicDailyLogRow[];
}

interface PublicDayDetailData {
  dateKey: string;
  timezone: string;
  reels: Array<{
    id: string;
    content_kind: ContentKind;
    posted_at: string;
    permalink: string | null;
    caption: string | null;
    views: number | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
  }>;
  posts: Array<{
    id: string;
    content_kind: ContentKind;
    posted_at: string;
    permalink: string | null;
    caption: string | null;
    views: number | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
  }>;
  stories: Array<{
    index: number;
    posted_at: string;
  }>;
}

type HistorySubView = "calendar" | "table" | "summary";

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

function formatReadableDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const monthName = MONTHS[m - 1] ?? "";
  return `${d} ${monthName} ${y}`;
}

const STATUS_FILTER_OPTIONS = [
  { value: "", label: "All Statuses", dot: "bg-fg-subtle" },
  { value: "complete", label: "Complete", dot: "bg-success" },
  { value: "partial", label: "Partial", dot: "bg-warning" },
  { value: "missed", label: "Missed", dot: "bg-danger" },
  { value: "incomplete", label: "Incomplete", dot: "bg-incomplete" },
] as const;

const CELL_COLORS: Record<DailyStatus, string> = {
  complete:
    "border border-success-border bg-success-soft text-success hover:brightness-115 hover:border-border-strong",
  partial:
    "border border-warning-border bg-warning-soft text-warning hover:brightness-115 hover:border-border-strong",
  missed:
    "border border-danger-border bg-danger-soft text-danger hover:brightness-115 hover:border-border-strong",
  incomplete:
    "border border-incomplete-border bg-incomplete-soft text-incomplete hover:brightness-115 hover:border-border-strong",
};

const CELL_GLOWS: Record<DailyStatus, string> = {
  complete: "glow-border glow-success glow-hover",
  partial: "glow-border glow-warning glow-hover",
  missed: "glow-border glow-danger glow-hover",
  incomplete: "glow-border glow-incomplete glow-hover",
};

function DailyStatusBadge({ level }: { level: DailyLevelInfo }) {
  const styles = {
    success:
      "border-success-border bg-success-soft text-success glow-chip-success",
    accent: "border-primary-border bg-primary-soft text-primary-light",
    warning:
      "border-warning-border bg-warning-soft text-warning glow-chip-warning",
    danger:
      "border-danger-border bg-danger-soft text-danger glow-chip-danger",
  }[level.tone];

  const Icon =
    level.level === 4
      ? CheckCircle2
      : level.level === 3
        ? Flame
        : level.level === 2
          ? Clock
          : AlertCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${styles}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{level.shortLabel}</span>
    </span>
  );
}

function MonthlyTierBadge({ level }: { level: MonthlyLevelInfo }) {
  const styles = {
    success:
      "border-success-border bg-success-soft text-success glow-chip-success",
    accent: "border-primary-border bg-primary-soft text-primary-light",
    warning:
      "border-warning-border bg-warning-soft text-warning glow-chip-warning",
    danger:
      "border-danger-border bg-danger-soft text-danger glow-chip-danger",
    incomplete:
      "border-incomplete-border bg-incomplete-soft text-incomplete",
  }[level.tone];

  const Icon =
    level.level === 4
      ? Trophy
      : level.level === 3
        ? Award
        : level.level === 2
          ? Sparkles
          : Medal;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${styles}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{level.label}</span>
    </span>
  );
}

function RankBadge({ rank }: { rank: number }) {
  if (rank === 1) {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-warning-border bg-warning-soft text-xs font-bold tabular-nums text-warning glow-chip-warning">
        #1
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary-border bg-primary-soft text-xs font-bold tabular-nums text-primary-light">
        #2
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-success-border bg-success-soft text-xs font-bold tabular-nums text-success">
        #3
      </span>
    );
  }
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-2 text-xs font-semibold tabular-nums text-fg-muted">
      {rank}
    </span>
  );
}

function ContentLinkChips({ links }: { links: PublicContentLink[] }) {
  if (links.length === 0) {
    return <span className="text-[11px] text-fg-faint">None posted</span>;
  }
  const visible = links.slice(0, 3);
  const extra = links.length - visible.length;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {visible.map((item) => {
        const label = getContentKindLabel(item.content_kind);
        const code = extractReelShortCode(item.permalink) || "Link";
        return (
          <a
            key={item.id}
            href={item.permalink || "#"}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border-strong bg-surface-3 px-2 py-0.5 text-[10.5px] font-medium text-fg-muted transition-colors duration-150 hover:border-primary-border hover:bg-primary-soft hover:text-fg"
          >
            <span className="font-semibold text-fg">{label}</span>
            <span className="font-mono text-[10px] opacity-80">
              /{code.slice(0, 6)}
            </span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
          </a>
        );
      })}
      {extra > 0 && (
        <span className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-fg-muted">
          +{extra} more
        </span>
      )}
    </div>
  );
}

function LogStatusChip({ status }: { status: DailyStatus }) {
  const cfg = {
    complete: {
      label: "Complete",
      cls: "border-success-border bg-success-soft text-success",
    },
    partial: {
      label: "Partial",
      cls: "border-warning-border bg-warning-soft text-warning",
    },
    missed: {
      label: "Missed",
      cls: "border-danger-border bg-danger-soft text-danger",
    },
    incomplete: {
      label: "Incomplete",
      cls: "border-incomplete-border bg-incomplete-soft text-incomplete",
    },
  }[status];

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
}

function CompanyBoardContent() {
  const searchParams = useSearchParams();
  const initialTab =
    searchParams.get("view") === "history" ? "history" : "live";

  const [activeView, setActiveView] = useState<"live" | "history">(initialTab);

  // Live Today state
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [liveData, setLiveData] = useState<PublicLiveBoardData | null>(null);
  const [liveLoading, setLiveLoading] = useState(true);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveSearch, setLiveSearch] = useState("");
  const [liveSelectedPageKeys, setLiveSelectedPageKeys] = useState<string[]>(
    []
  );
  const [livePickerOpen, setLivePickerOpen] = useState(false);

  // Monthly History & Logs state (mirrors full /history experience across all months!)
  const now = useMemo(() => new Date(), []);
  const [historySubView, setHistorySubView] =
    useState<HistorySubView>("calendar");
  const [histMonth, setHistMonth] = useState<number>(now.getMonth() + 1);
  const [histYear, setHistYear] = useState<number>(now.getFullYear());
  const [histData, setHistData] = useState<PublicHistoryData | null>(null);
  const [histLoading, setHistLoading] = useState(false);
  const [histError, setHistError] = useState<string | null>(null);

  // History Filters matching /history
  const [selectedPageKeys, setSelectedPageKeys] = useState<string[]>([]);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);
  const [histStatusFilter, setHistStatusFilter] = useState<string>("");
  const [logLimit, setLogLimit] = useState(60);

  // Sorting for Daily Table & Monthly Summary
  const [tableSort, setTableSort] = useState<{
    key: "date" | "city_name" | "status" | "stories_count" | "reels_count" | "daily_work_pct";
    dir: "asc" | "desc";
  }>({ key: "date", dir: "desc" });
  const [summarySort, setSummarySort] = useState<{
    key:
      | "rank"
      | "city_name"
      | "complete_days"
      | "partial_days"
      | "missed_days"
      | "incomplete_days"
      | "compliance_rate"
      | "stories_shared"
      | "reels_published"
      | "monthly_views";
    dir: "asc" | "desc";
  }>({ key: "rank", dir: "asc" });

  // Day Inspection ModalDrawer state (click any colored day cell or Inspect button!)
  const [selectedDay, setSelectedDay] = useState<{
    pageKey: string;
    cityName: string;
    ownerLabel: string;
    date: string;
    record: PublicDailyLogRow;
  } | null>(null);
  const [dayDetail, setDayDetail] = useState<PublicDayDetailData | null>(null);
  const [dayDetailLoading, setDayDetailLoading] = useState(false);

  const livePickerRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const statusPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (
        livePickerRef.current &&
        !livePickerRef.current.contains(e.target as Node)
      ) {
        setLivePickerOpen(false);
      }
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPagePickerOpen(false);
      }
      if (
        statusPickerRef.current &&
        !statusPickerRef.current.contains(e.target as Node)
      ) {
        setStatusPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const loadLive = useCallback(
    async (dateOverride?: string, silent = false) => {
      const qs = dateOverride
        ? `?date=${encodeURIComponent(dateOverride)}`
        : "";
      const url = `/api/public/board${qs}`;
      if (silent) {
        setLiveRefreshing(true);
        invalidateClientCache("/api/public/board");
      } else {
        const cached = getCachedJson<PublicLiveBoardData>(url);
        if (cached) {
          setLiveData(cached);
          setLiveLoading(false);
          if (!dateOverride && !selectedDate) setSelectedDate(cached.dateKey);
        } else {
          setLiveLoading(true);
        }
      }
      setLiveError(null);
      try {
        const json = await fetchJsonCached<PublicLiveBoardData>(url, {
          force: silent,
          staleMs: 20_000,
        });
        setLiveData(json);
        if (!dateOverride && !selectedDate) {
          setSelectedDate(json.dateKey);
        }
      } catch (err) {
        setLiveError(
          err instanceof Error ? err.message : "Failed to load live board"
        );
      } finally {
        setLiveLoading(false);
        setLiveRefreshing(false);
      }
    },
    [selectedDate]
  );

  const loadHistory = useCallback(
    async (y: number, m: number, force = false) => {
      const url = `/api/public/board/history?year=${y}&month=${m}`;
      if (force) {
        invalidateClientCache("/api/public/board/history");
        setHistLoading(true);
      } else {
        const cached = getCachedJson<PublicHistoryData>(url);
        if (cached) {
          setHistData(cached);
          setHistLoading(false);
        } else {
          setHistLoading(true);
        }
      }
      setHistError(null);
      try {
        const json = await fetchJsonCached<PublicHistoryData>(url, {
          force,
          staleMs: 30_000,
        });
        setHistData(json);
      } catch (err) {
        setHistError(
          err instanceof Error ? err.message : "Failed to load monthly history"
        );
      } finally {
        setHistLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    loadLive(selectedDate || undefined);
  }, [selectedDate, loadLive]);

  // Auto-refresh live board every 30s during the 10:00–10:30 PM IST closing window
  const boardInAutoRefresh = Boolean(
    activeView === "live" &&
      liveData?.isToday &&
      liveData?.dayWindow?.inAutoRefreshWindow
  );
  useEffect(() => {
    if (!boardInAutoRefresh) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadLive(selectedDate || undefined, true);
    }, 30_000);
    return () => clearInterval(id);
  }, [boardInAutoRefresh, loadLive, selectedDate]);

  useEffect(() => {
    if (activeView === "history") {
      loadHistory(histYear, histMonth);
    }
  }, [activeView, histYear, histMonth, loadHistory]);

  const openDayDrawer = useCallback(async (log: PublicDailyLogRow) => {
    setSelectedDay({
      pageKey: log.page_key,
      cityName: log.city_name,
      ownerLabel: log.owner_label,
      date: log.date,
      record: log,
    });
    setDayDetail(null);
    setDayDetailLoading(true);
    try {
      const res = await fetch(
        `/api/public/board/history?detailPageKey=${encodeURIComponent(
          log.page_key
        )}&detailDate=${encodeURIComponent(log.date)}`,
        { cache: "no-store" }
      );
      const json = await res.json();
      if (res.ok) {
        setDayDetail(json);
      }
    } finally {
      setDayDetailLoading(false);
    }
  }, []);

  const shiftHistoryMonth = (delta: number) => {
    let m = histMonth + delta;
    let y = histYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setHistMonth(m);
    setHistYear(y);
  };

  const togglePageSelection = (pageKey: string) => {
    setSelectedPageKeys((prev) =>
      prev.includes(pageKey)
        ? prev.filter((k) => k !== pageKey)
        : [...prev, pageKey]
    );
  };

  const hasHistFilters =
    selectedPageKeys.length > 0 || Boolean(histStatusFilter);

  const resetHistFilters = () => {
    setSelectedPageKeys([]);
    setHistStatusFilter("");
    setPagePickerOpen(false);
    setStatusPickerOpen(false);
  };

  const toggleLiveAccountSelection = (pageKey: string) => {
    setLiveSelectedPageKeys((prev) =>
      prev.includes(pageKey)
        ? prev.filter((k) => k !== pageKey)
        : [...prev, pageKey]
    );
  };

  const filteredLiveRows = useMemo(() => {
    if (!liveData) return [];
    const q = liveSearch.trim().toLowerCase();
    return liveData.rows.filter((r) => {
      if (
        liveSelectedPageKeys.length > 0 &&
        !liveSelectedPageKeys.includes(r.page_key)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.city_name.toLowerCase().includes(q) ||
        r.owner_label.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q)
      );
    });
  }, [liveData, liveSearch, liveSelectedPageKeys]);

  // Lookup map `${pageKey}:${YYYY-MM-DD}` -> PublicDailyLogRow for Monthly Calendar cells
  const logLookup = useMemo(() => {
    const map = new Map<string, PublicDailyLogRow>();
    if (!histData) return map;
    for (const log of histData.logs) {
      map.set(`${log.page_key}:${log.date}`, log);
    }
    return map;
  }, [histData]);

  // Calendar dates for the active month
  const visibleCalendarDates = useMemo(() => {
    return histData?.calendarDates ?? [];
  }, [histData]);

  // Filtered pages / summary rows for Monthly Calendar & Monthly Summary
  const filteredLeaderboard = useMemo(() => {
    if (!histData) return [];
    const rows = histData.leaderboard.filter((r) => {
      if (
        selectedPageKeys.length > 0 &&
        !selectedPageKeys.includes(r.page_key)
      ) {
        return false;
      }
      return true;
    });

    const dir = summarySort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const k = summarySort.key;
      if (k === "city_name") return a.city_name.localeCompare(b.city_name) * dir;
      const va = (a[k] ?? -1) as number;
      const vb = (b[k] ?? -1) as number;
      return (va - vb) * dir;
    });
  }, [histData, selectedPageKeys, summarySort]);

  // Filtered & sorted rows for Daily Table
  const filteredLogs = useMemo(() => {
    if (!histData) return [];
    const allowedPages = new Set(filteredLeaderboard.map((r) => r.page_key));
    const list = histData.logs.filter((log) => {
      if (!allowedPages.has(log.page_key)) return false;
      if (histStatusFilter && log.status !== histStatusFilter) return false;
      return true;
    });

    const dir = tableSort.dir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const k = tableSort.key;
      if (k === "date") return a.date.localeCompare(b.date) * dir;
      if (k === "city_name") return a.city_name.localeCompare(b.city_name) * dir;
      if (k === "status") return a.status.localeCompare(b.status) * dir;
      return (a[k] - b[k]) * dir;
    });
  }, [histData, filteredLeaderboard, histStatusFilter, tableSort]);

  const toggleTableSort = (key: typeof tableSort.key) => {
    setTableSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "city_name" ? "asc" : "desc" }
    );
  };

  const toggleSummarySort = (key: typeof summarySort.key) => {
    setSummarySort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "rank" || key === "city_name" ? "asc" : "desc" }
    );
  };

  const podium = useMemo(() => {
    if (!histData) return [];
    return histData.leaderboard.slice(0, 3);
  }, [histData]);

  return (
    <div className="min-h-screen bg-bg text-fg">
      {/* Unified 64px Sticky Top Navbar */}
      <header className="glow-edge-b sticky top-0 z-30 min-h-[64px] border-b border-border bg-surface/95 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:min-h-[63px] lg:flex-nowrap lg:px-8 lg:py-0">
          {/* Left: Brand + (Company Leaderboard) */}
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-8 w-8 shrink-0" size={32} />
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="font-display truncate text-[15px] font-semibold tracking-tight text-fg sm:text-[16px]">
                ClubX Tracker
              </span>
              <span className="hidden shrink-0 text-xs font-medium text-fg-muted sm:inline">
                (Company Leaderboard)
              </span>
            </div>
          </div>

          {/* Center/Right: Live Today <-> Monthly History & Logs switcher + Theme + Admin Sign In */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Company Board sections"
              className="seg-group inline-flex text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeView === "live"}
                onClick={() => setActiveView("live")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold whitespace-nowrap ${
                  activeView === "live" ? "seg-item-active" : "seg-item"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Live Today
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeView === "history"}
                onClick={() => setActiveView("history")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold whitespace-nowrap ${
                  activeView === "history" ? "seg-item-active" : "seg-item"
                }`}
              >
                <History className="h-3.5 w-3.5" />
                Monthly History &amp; Logs
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                activeView === "live"
                  ? loadLive(selectedDate || undefined, true)
                  : loadHistory(histYear, histMonth, true)
              }
              disabled={liveRefreshing || histLoading}
              title="Refresh board"
              className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  liveRefreshing || histLoading ? "animate-spin" : ""
                }`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            <ThemeToggle variant="icon" />

            <Link
              href="/login"
              className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Admin Sign In</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        {/* ================================================================
            VIEW 1: LIVE TODAY TEAM PROGRESS & LEADERBOARD
            ================================================================ */}
        {activeView === "live" && (
          <div className="space-y-5">
            {liveError && (
              <div className="glow-border glow-danger flex items-center justify-between gap-3 rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-xs text-danger">
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {liveError}
                </span>
                <button
                  type="button"
                  onClick={() => loadLive(selectedDate || undefined)}
                  className="font-semibold underline"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Clean Editorial Header: Today's Team Progress + Unboxed Timeline with Full Date */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h1 className="font-display text-lg font-semibold tracking-tight text-fg sm:text-[19px]">
                    Today&apos;s Team Progress
                  </h1>
                  {liveData && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium tabular-nums text-fg-muted">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                      <span>
                        12:00 AM &ndash;{" "}
                        {formatHourLabel12h(liveData.managerReviewTime || "22:30")} IST
                        &middot; {formatReadableDateKey(liveData.dateKey)}
                      </span>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-fg-muted">
                  Daily target:{" "}
                  <strong className="font-semibold text-fg">
                    {liveData?.defaultStoryMin ?? 15} Stories +{" "}
                    {liveData?.defaultReelMin ?? 2} Reels
                  </strong>
                  {liveData?.isToday && liveData?.dayWindow?.inAutoRefreshWindow
                    ? ` · Auto-refreshing (${formatHourLabel12h(liveData.dailyCutoffHour)}–${formatHourLabel12h(liveData.managerReviewTime || "22:30")} IST)`
                    : liveData?.isToday && liveData?.dayWindow?.cutoffPassed
                      ? ` · Finalized at ${formatHourLabel12h(liveData.managerReviewTime || "22:30")} IST`
                      : ""}
                  {liveData?.lastSyncedAt
                    ? ` · Updated ${formatRelativeTime(liveData.lastSyncedAt)}`
                    : ""}
                </p>
              </div>

              {liveData && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDate(addDaysToDateKey(liveData.dateKey, -1))
                    }
                    aria-label="Previous day"
                    className="btn-secondary-dark inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="date"
                    max={liveData.todayKey}
                    value={liveData.dateKey}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="input-dark h-8 rounded-lg px-2.5 text-xs font-semibold tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={liveData.isToday}
                    onClick={() =>
                      setSelectedDate(addDaysToDateKey(liveData.dateKey, 1))
                    }
                    aria-label="Next day"
                    className="btn-secondary-dark inline-flex h-8 w-8 items-center justify-center rounded-lg"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  {!liveData.isToday && (
                    <button
                      type="button"
                      onClick={() => setSelectedDate(liveData.todayKey)}
                      className="inline-flex h-8 items-center rounded-lg border border-primary-border bg-primary-soft px-2.5 text-xs font-semibold text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
                    >
                      Today
                    </button>
                  )}
                </div>
              )}
            </div>

            {liveLoading && !liveData ? (
              <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="skeleton-shimmer h-24 rounded-xl border border-border"
                  />
                ))}
              </div>
            ) : liveData ? (
              <>
                {/* 4 Executive Summary KPIs */}
                <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
                  <MetricCard
                    label="Target Complete"
                    value={`${liveData.summary.completedCount}/${liveData.summary.totalPages}`}
                    badge={
                      liveData.summary.totalPages > 0
                        ? `${Math.round(
                            (liveData.summary.completedCount /
                              liveData.summary.totalPages) *
                              100
                          )}%`
                        : "0%"
                    }
                    subtext="Hit both Stories & Reels targets"
                    tone={
                      liveData.summary.completedCount ===
                        liveData.summary.totalPages &&
                      liveData.summary.totalPages > 0
                        ? "success"
                        : "accent"
                    }
                    icon={<Trophy className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Stories Shared"
                    value={`${liveData.summary.storiesPosted}/${liveData.summary.storiesTarget}`}
                    badge={
                      liveData.summary.storiesTarget > 0
                        ? `${Math.round(
                            (liveData.summary.storiesPosted /
                              liveData.summary.storiesTarget) *
                              100
                          )}%`
                        : "0%"
                    }
                    subtext={`${liveData.rows.filter((r) => r.stories_done).length}/${liveData.summary.totalPages} pages hit story target`}
                    tone="accent"
                    icon={<Images className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Reels Published"
                    value={`${liveData.summary.reelsPosted}/${liveData.summary.reelsTarget}`}
                    badge={
                      liveData.summary.reelsTarget > 0
                        ? `${Math.round(
                            (liveData.summary.reelsPosted /
                              liveData.summary.reelsTarget) *
                              100
                          )}%`
                        : "0%"
                    }
                    subtext={
                      liveData.summary.postsTotal > 0
                        ? `+ ${liveData.summary.postsTotal} Carousel/Post items`
                        : `${liveData.rows.filter((r) => r.reels_done).length}/${liveData.summary.totalPages} pages hit reel target`
                    }
                    tone="accent"
                    icon={<Film className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Team Avg. Progress"
                    value={`${liveData.summary.avgDailyPct}%`}
                    badge={liveData.cycle.label}
                    subtext={`Day ${liveData.cycle.elapsedDays}/${liveData.cycle.totalDays} of ${liveData.cycle.label}`}
                    tone={
                      liveData.summary.avgDailyPct >= 80
                        ? "success"
                        : liveData.summary.avgDailyPct >= 40
                          ? "warning"
                          : "danger"
                    }
                    icon={<TrendingUp className="h-3.5 w-3.5" />}
                  />
                </div>

                {/* Clean Search Bar + Account Filter Button ONLY (no Level 1-4 chips) */}
                <div className="card-panel z-20 space-y-2.5 p-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative min-w-[220px] flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                      <input
                        type="text"
                        value={liveSearch}
                        onChange={(e) => setLiveSearch(e.target.value)}
                        placeholder="Search account, handler name, or @handle..."
                        className="input-dark h-9 w-full rounded-lg pl-9 pr-8 text-xs"
                      />
                      {liveSearch && (
                        <button
                          type="button"
                          onClick={() => setLiveSearch("")}
                          aria-label="Clear search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-subtle hover:text-fg"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Single Account Filter Button — opens vertical list of all pages */}
                    <div className="relative" ref={livePickerRef}>
                      <button
                        type="button"
                        aria-expanded={livePickerOpen}
                        aria-haspopup="listbox"
                        onClick={() => setLivePickerOpen((o) => !o)}
                        className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-xs font-semibold transition-all duration-150 ${
                          liveSelectedPageKeys.length > 0
                            ? "chip-filter-active"
                            : "btn-secondary-dark text-fg"
                        }`}
                      >
                        <Filter className="h-3.5 w-3.5 opacity-85" />
                        <span>
                          {liveSelectedPageKeys.length > 0
                            ? `Accounts (${liveSelectedPageKeys.length})`
                            : "Filter Accounts"}
                        </span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 opacity-65 transition-transform duration-150 ${
                            livePickerOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>

                      {livePickerOpen && (
                        <div
                          role="listbox"
                          aria-label="Filter pages"
                          className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl"
                        >
                          <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[11px]">
                            <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                              All Pages ({liveData.rows.length})
                            </span>
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setLiveSelectedPageKeys(
                                    liveData.rows.map((r) => r.page_key)
                                  )
                                }
                                className="font-semibold text-primary-light hover:underline"
                              >
                                Select all
                              </button>
                              {liveSelectedPageKeys.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setLiveSelectedPageKeys([])}
                                  className="text-fg-muted hover:text-fg"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="max-h-72 flex flex-col gap-0.5 overflow-y-auto p-1.5">
                            {liveData.rows.length === 0 ? (
                              <div className="px-3 py-4 text-center text-xs text-fg-muted">
                                No pages connected yet.
                              </div>
                            ) : (
                              liveData.rows.map((r) => {
                                const checked = liveSelectedPageKeys.includes(
                                  r.page_key
                                );
                                return (
                                  <label
                                    key={r.page_key}
                                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors duration-150 ${
                                      checked
                                        ? "bg-primary-soft text-fg"
                                        : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                                    }`}
                                  >
                                    <span className="flex min-w-0 items-center gap-2.5">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          toggleLiveAccountSelection(r.page_key)
                                        }
                                        className="h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-surface accent-primary"
                                      />
                                      <span className="min-w-0">
                                        <span className="block truncate font-semibold text-fg">
                                          {r.city_name}
                                        </span>
                                        {r.username && (
                                          <span className="block truncate text-[10.5px] text-fg-subtle">
                                            @{r.username}
                                          </span>
                                        )}
                                      </span>
                                    </span>
                                    <span className="max-w-[96px] shrink-0 truncate text-[10.5px] font-medium text-fg-subtle">
                                      {r.owner_label}
                                    </span>
                                  </label>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {(liveSelectedPageKeys.length > 0 || liveSearch) && (
                      <button
                        type="button"
                        onClick={() => {
                          setLiveSelectedPageKeys([]);
                          setLiveSearch("");
                          setLivePickerOpen(false);
                        }}
                        className="btn-secondary-dark inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                      >
                        <X className="h-3.5 w-3.5" />
                        Reset
                      </button>
                    )}
                  </div>

                  {liveSelectedPageKeys.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                      <span className="text-[11px] font-medium text-fg-subtle">
                        Filtered accounts:
                      </span>
                      {liveSelectedPageKeys.map((pk) => {
                        const acc = liveData.rows.find(
                          (x) => x.page_key === pk
                        );
                        if (!acc) return null;
                        return (
                          <span
                            key={pk}
                            className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light"
                          >
                            {acc.city_name}
                            <button
                              type="button"
                              onClick={() => toggleLiveAccountSelection(pk)}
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

                {/* Live Leaderboard Table (Desktop md+) */}
                <div className="card-surface hidden overflow-hidden md:block">
                  <div className="glow-edge-b flex items-center justify-between border-b border-border bg-surface-2 px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <Trophy className="h-4 w-4 text-primary-light" />
                      <h2 className="text-xs font-bold uppercase tracking-wider text-fg">
                        Live Team Leaderboard &mdash; {liveData.dateKey}
                      </h2>
                    </div>
                    <span className="text-[11.5px] font-medium tabular-nums text-fg-muted">
                      Showing {filteredLiveRows.length} of{" "}
                      {liveData.summary.totalPages}{" "}
                      {liveData.summary.totalPages === 1 ? "account" : "accounts"}
                    </span>
                  </div>

                  {filteredLiveRows.length === 0 ? (
                    <div className="px-6 py-12 text-center text-xs text-fg-muted">
                      No accounts match this filter right now.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[13px]">
                        <thead>
                          <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                            <th className="w-16 px-5 py-3">Rank</th>
                            <th className="px-4 py-3">Account &amp; Handler</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="w-44 px-4 py-3">Stories</th>
                            <th className="px-4 py-3">Reels &amp; Posts</th>
                            <th className="px-4 py-3">Live Content Links</th>
                            <th className="px-4 py-3 text-right">Today %</th>
                            <th className="px-5 py-3 text-right">
                              Monthly Views
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border bg-surface">
                          {filteredLiveRows.map((row) => (
                            <tr
                              key={row.page_key}
                              className="transition-colors duration-150 hover:bg-surface-3"
                            >
                              <td className="px-5 py-3.5">
                                <RankBadge rank={row.rank} />
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="font-semibold text-fg">
                                  {row.city_name}
                                </div>
                                <div className="mt-0.5 text-[11.5px] text-fg-muted">
                                  <span className="font-medium text-fg">
                                    {row.owner_label}
                                  </span>
                                  {row.username ? (
                                    <span className="text-fg-subtle">
                                      {" "}
                                      &middot; @{row.username}
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <DailyStatusBadge level={row.level} />
                                <div className="mt-1.5 flex items-center gap-1">
                                  {row.recent_7d.map((d) => {
                                    const dotCls =
                                      d.status === "complete"
                                        ? "bg-success"
                                        : d.status === "partial"
                                          ? "bg-warning"
                                          : d.status === "missed"
                                            ? "bg-danger"
                                            : "bg-surface-3 border border-border-strong";
                                    return (
                                      <span
                                        key={d.date}
                                        title={`${d.date}: ${d.status ?? "No data"}`}
                                        className={`h-2 w-2 rounded-full ${dotCls}`}
                                      />
                                    );
                                  })}
                                  <span className="ml-1 text-[10px] tabular-nums text-fg-subtle">
                                    7d: {row.days_7d_met}/{row.days_7d_countable}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex items-center justify-between text-xs font-semibold tabular-nums">
                                  <span
                                    className={
                                      row.stories_done
                                        ? "text-success"
                                        : "text-fg"
                                    }
                                  >
                                    {row.stories_count}/{row.story_min}
                                  </span>
                                  {row.stories_done ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                                  ) : (
                                    <span className="text-[11px] font-medium text-danger">
                                      -{row.story_min - row.stories_count}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1">
                                  <ProgressBar
                                    current={row.stories_count}
                                    target={row.story_min}
                                    showFraction={false}
                                    tone={
                                      row.stories_done
                                        ? "success"
                                        : row.stories_count > 0
                                          ? "warning"
                                          : "danger"
                                    }
                                  />
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                      row.reels_done
                                        ? "border-success-border bg-success-soft text-success"
                                        : "border-danger-border bg-danger-soft text-danger"
                                    }`}
                                  >
                                    <Film className="h-3 w-3" />
                                    {row.reels_count}/{row.reel_min}{" "}
                                    {row.reel_min === 1 ? "Reel" : "Reels"}
                                  </span>
                                  {row.posts_count > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-full border border-border-strong bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-fg-muted">
                                      <Layers className="h-2.5 w-2.5 text-primary-light" />
                                      {row.carousels_count > 0
                                        ? `${row.carousels_count} Carousel${row.carousels_count === 1 ? "" : "s"}`
                                        : ""}
                                      {row.carousels_count > 0 &&
                                      row.single_posts_count > 0
                                        ? " · "
                                        : ""}
                                      {row.single_posts_count > 0
                                        ? `${row.single_posts_count} Post${row.single_posts_count === 1 ? "" : "s"}`
                                        : ""}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <ContentLinkChips links={row.content_links} />
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <div
                                  className={`text-sm font-bold tabular-nums ${
                                    row.level.tone === "success"
                                      ? "text-success"
                                      : row.level.tone === "accent"
                                        ? "text-primary-light"
                                        : row.level.tone === "warning"
                                          ? "text-warning"
                                          : "text-danger"
                                  }`}
                                >
                                  {row.daily_work_pct}%
                                </div>
                                <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                  Mo: {formatPct(row.monthly_compliance_pct)}
                                </div>
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="font-semibold tabular-nums text-fg">
                                  {formatCompact(row.monthly_views)}
                                </div>
                                <div className="text-[10.5px] tabular-nums text-fg-subtle">
                                  {row.monthly_reels}{" "}
                                  {row.monthly_reels === 1 ? "reel" : "reels"}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Mobile Cards (< md) */}
                <div className="space-y-3 md:hidden">
                  {filteredLiveRows.map((row) => (
                    <div
                      key={row.page_key}
                      className="card-surface space-y-3 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <RankBadge rank={row.rank} />
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-fg">
                              {row.city_name}
                            </div>
                            <div className="truncate text-xs text-fg-muted">
                              {row.owner_label}
                              {row.username ? ` · @${row.username}` : ""}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-sm font-bold tabular-nums ${
                            row.level.tone === "success"
                              ? "text-success"
                              : row.level.tone === "accent"
                                ? "text-primary-light"
                                : row.level.tone === "warning"
                                  ? "text-warning"
                                  : "text-danger"
                          }`}
                        >
                          {row.daily_work_pct}%
                        </span>
                      </div>

                      <DailyStatusBadge level={row.level} />

                      <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-2 p-2.5">
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-semibold">
                            <span className="text-fg-muted">Stories</span>
                            <span className="tabular-nums text-fg">
                              {row.stories_count}/{row.story_min}
                            </span>
                          </div>
                          <div className="mt-1">
                            <ProgressBar
                              current={row.stories_count}
                              target={row.story_min}
                              showFraction={false}
                              tone={row.stories_done ? "success" : "warning"}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-semibold">
                            <span className="text-fg-muted">Reels</span>
                            <span
                              className={`tabular-nums ${
                                row.reels_done ? "text-success" : "text-danger"
                              }`}
                            >
                              {row.reels_count}/{row.reel_min}
                            </span>
                          </div>
                          <div className="mt-1">
                            <ProgressBar
                              current={row.reels_count}
                              target={row.reel_min}
                              showFraction={false}
                              tone={row.reels_done ? "success" : "danger"}
                            />
                          </div>
                        </div>
                      </div>

                      {row.content_links.length > 0 && (
                        <div>
                          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-fg-subtle">
                            Live Links
                          </div>
                          <ContentLinkChips links={row.content_links} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* ================================================================
            VIEW 2: FULL MONTHLY HISTORY (Calendar + Daily Table + Monthly Summary)
            Matches /history with all months, filters & interactive Day Drawer!
            ================================================================ */}
        {activeView === "history" && (
          <div className="space-y-4">
            {histError && (
              <div className="glow-border glow-danger flex items-center justify-between gap-3 rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-xs text-danger">
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {histError}
                </span>
                <button
                  type="button"
                  onClick={() => loadHistory(histYear, histMonth)}
                  className="font-semibold underline"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Clean Editorial Header */}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-lg font-semibold tracking-tight text-fg">
                  Monthly History
                </h1>
                {histData && (
                  <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-fg-muted">
                    {histData.cycle.label}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-fg-muted">
                Permanent day-by-day record across all months
                {histData
                  ? ` · ${histData.cycle.startDateKey} to ${histData.cycle.endDateKey}`
                  : ""}
              </p>
            </div>

            {/* Balanced 3-Zone Bar: Month/Year (Left) | View Tabs (Center) | Page & Status Filters (Right) */}
            <div className="card-panel z-20 space-y-2.5 px-3.5 py-2.5">
              <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[1fr_auto_1fr]">
                {/* LEFT: Sleek Month / Year Stepper */}
                <div className="flex items-center justify-start">
                  <div className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => shiftHistoryMonth(-1)}
                      aria-label="Previous month"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <div className="flex items-center gap-0.5 px-1">
                      <select
                        value={histMonth}
                        aria-label="Month"
                        onChange={(e) => setHistMonth(Number(e.target.value))}
                        className="cursor-pointer rounded-md bg-transparent px-2 py-1 text-xs font-semibold text-fg transition-colors hover:bg-surface-3 focus:outline-none"
                      >
                        {MONTHS.map((m, idx) => (
                          <option key={m} value={idx + 1}>
                            {m}
                          </option>
                        ))}
                      </select>
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-px bg-border"
                      />
                      <select
                        value={histYear}
                        aria-label="Year"
                        onChange={(e) => setHistYear(Number(e.target.value))}
                        className="cursor-pointer rounded-md bg-transparent px-2 py-1 text-xs font-semibold tabular-nums text-fg transition-colors hover:bg-surface-3 focus:outline-none"
                      >
                        {(
                          histData?.availableYears ?? [
                            now.getFullYear() + 1,
                            now.getFullYear(),
                            now.getFullYear() - 1,
                          ]
                        ).map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => shiftHistoryMonth(1)}
                      aria-label="Next month"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* CENTER: Monthly Calendar | Daily Table | Monthly Summary */}
                <div className="flex items-center justify-start lg:justify-center">
                  <div className="seg-group inline-flex h-9 items-center gap-0.5 rounded-lg p-1 text-xs">
                    {(
                      [
                        {
                          id: "calendar" as const,
                          label: "Monthly Calendar",
                          icon: Calendar,
                        },
                        {
                          id: "table" as const,
                          label: "Daily Table",
                          icon: Table2,
                        },
                        {
                          id: "summary" as const,
                          label: "Monthly Summary",
                          icon: BarChart3,
                        },
                      ] as const
                    ).map((t) => {
                      const Icon = t.icon;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setHistorySubView(t.id)}
                          className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-semibold transition-all duration-150 whitespace-nowrap ${
                            historySubView === t.id
                              ? "seg-item-active"
                              : "seg-item"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* RIGHT: Matching Vertical Pages Filter + Custom Status Dropdown + Reset */}
                <div className="flex flex-wrap items-center justify-start gap-2 lg:justify-end">
                  <div className="relative shrink-0" ref={pickerRef}>
                    <button
                      type="button"
                      aria-expanded={pagePickerOpen}
                      aria-haspopup="listbox"
                      onClick={() => {
                        setPagePickerOpen((o) => !o);
                        setStatusPickerOpen(false);
                      }}
                      className={`inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition-all duration-150 ${
                        selectedPageKeys.length > 0
                          ? "chip-filter-active"
                          : "btn-secondary-dark text-fg"
                      }`}
                    >
                      <Filter className="h-3.5 w-3.5 opacity-80" />
                      <span>
                        {selectedPageKeys.length > 0
                          ? `Pages (${selectedPageKeys.length})`
                          : `All Pages (${histData?.leaderboard.length ?? 0})`}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${
                          pagePickerOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {pagePickerOpen && histData && (
                      <div
                        role="listbox"
                        aria-label="Filter pages"
                        className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl"
                      >
                        <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[11px]">
                          <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                            All Pages ({histData.leaderboard.length})
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedPageKeys(
                                  histData.leaderboard.map((p) => p.page_key)
                                )
                              }
                              className="font-semibold text-primary-light hover:underline"
                            >
                              Select all
                            </button>
                            {selectedPageKeys.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedPageKeys([])}
                                className="text-fg-muted hover:text-fg"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="max-h-72 flex flex-col gap-0.5 overflow-y-auto p-1.5">
                          {histData.leaderboard.length === 0 ? (
                            <div className="px-3 py-4 text-center text-xs text-fg-muted">
                              No pages available.
                            </div>
                          ) : (
                            histData.leaderboard.map((p) => {
                              const checked = selectedPageKeys.includes(
                                p.page_key
                              );
                              return (
                                <label
                                  key={p.page_key}
                                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition-colors duration-150 ${
                                    checked
                                      ? "bg-primary-soft text-fg"
                                      : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        togglePageSelection(p.page_key)
                                      }
                                      className="h-3.5 w-3.5 shrink-0 rounded border-border-strong bg-surface accent-primary"
                                    />
                                    <span className="min-w-0">
                                      <span className="block truncate font-semibold text-fg">
                                        {p.city_name}
                                      </span>
                                      {p.username && (
                                        <span className="block truncate text-[10.5px] text-fg-subtle">
                                          @{p.username}
                                        </span>
                                      )}
                                    </span>
                                  </span>
                                  <span className="max-w-[96px] shrink-0 truncate text-[10.5px] font-medium text-fg-subtle">
                                    {p.owner_label}
                                  </span>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Custom Matching Status Dropdown */}
                  <div className="relative shrink-0" ref={statusPickerRef}>
                    {(() => {
                      const activeOpt =
                        STATUS_FILTER_OPTIONS.find(
                          (o) => o.value === histStatusFilter
                        ) ?? STATUS_FILTER_OPTIONS[0];
                      return (
                        <button
                          type="button"
                          aria-expanded={statusPickerOpen}
                          aria-haspopup="listbox"
                          onClick={() => {
                            setStatusPickerOpen((o) => !o);
                            setPagePickerOpen(false);
                          }}
                          className={`inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition-all duration-150 ${
                            histStatusFilter
                              ? "chip-filter-active"
                              : "btn-secondary-dark text-fg"
                          }`}
                        >
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              histStatusFilter ? "bg-current" : activeOpt.dot
                            }`}
                          />
                          <span>{activeOpt.label}</span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${
                              statusPickerOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                      );
                    })()}

                    {statusPickerOpen && (
                      <div
                        role="listbox"
                        aria-label="Filter by status"
                        className="popover-surface absolute right-0 top-full z-40 mt-2 w-44 overflow-hidden rounded-xl p-1.5"
                      >
                        <div className="flex flex-col gap-0.5">
                          {STATUS_FILTER_OPTIONS.map((opt) => {
                            const selected = histStatusFilter === opt.value;
                            return (
                              <button
                                key={opt.value || "all"}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onClick={() => {
                                  setHistStatusFilter(opt.value);
                                  setStatusPickerOpen(false);
                                }}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors duration-150 ${
                                  selected
                                    ? "bg-primary-soft font-semibold text-fg"
                                    : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                                }`}
                              >
                                <span className="flex items-center gap-2">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${opt.dot}`}
                                  />
                                  <span>{opt.label}</span>
                                </span>
                                {selected && (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-primary-light" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {hasHistFilters && (
                    <button
                      type="button"
                      onClick={resetHistFilters}
                      className="btn-secondary-dark inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
                    >
                      <X className="h-3.5 w-3.5" /> Reset
                    </button>
                  )}
                </div>
              </div>

              {selectedPageKeys.length > 0 && histData && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                  <span className="text-[11px] font-medium text-fg-subtle">
                    Showing:
                  </span>
                  {selectedPageKeys.map((pk) => {
                    const p = histData.leaderboard.find(
                      (x) => x.page_key === pk
                    );
                    if (!p) return null;
                    return (
                      <span
                        key={pk}
                        className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light"
                      >
                        {p.city_name}
                        <button
                          type="button"
                          onClick={() => togglePageSelection(pk)}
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

            {histLoading && !histData ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="skeleton-shimmer h-24 rounded-xl border border-border"
                  />
                ))}
              </div>
            ) : histData ? (
              <>
                {/* 4 Compact Monthly KPI Cards */}
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <MetricCard
                    label="Monthly Compliance"
                    value={formatPct(histData.summary.fleetCompliancePct)}
                    badge={histData.cycle.label}
                    subtext={`${histData.summary.totalCompleteDays}/${histData.summary.totalCountableDays} page-days hit target`}
                    tone={
                      (histData.summary.fleetCompliancePct ?? 0) >= 80
                        ? "success"
                        : (histData.summary.fleetCompliancePct ?? 0) >= 60
                          ? "warning"
                          : "danger"
                    }
                    icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Top Consistent Pages"
                    value={`${histData.summary.championsCount}/${histData.summary.totalPages}`}
                    badge="≥80% SLA"
                    subtext="Tier S Champion & Tier A Consistent"
                    tone="accent"
                    icon={<Trophy className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Monthly Content"
                    value={`${formatNumber(histData.summary.totalReels)} Reels`}
                    subtext={`${formatNumber(histData.summary.totalStories)} Stories${histData.summary.totalPosts > 0 ? ` · ${formatNumber(histData.summary.totalPosts)} Posts/Carousels` : ""}`}
                    tone="accent"
                    icon={<Film className="h-3.5 w-3.5" />}
                  />
                  <MetricCard
                    label="Monthly Reel Views"
                    value={formatCompact(histData.summary.totalViews)}
                    badge={histData.cycle.label}
                    subtext={
                      histData.summary.totalViews !== null
                        ? "Cumulative views on month reels"
                        : "Awaiting reel insights data"
                    }
                    tone="accent"
                    icon={<TrendingUp className="h-3.5 w-3.5" />}
                  />
                </div>

                {/* ======================================================
                    SUB-VIEW A: MONTHLY CALENDAR PER PAGE (matches /history!)
                    ====================================================== */}
                {historySubView === "calendar" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-3 px-0.5 text-[11.5px] text-fg-muted">
                      <div className="glow-border glow-1 inline-flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface-2 px-3 py-1">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-success" />{" "}
                          Complete
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-warning" />{" "}
                          Partial
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-danger" />{" "}
                          Missed
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-incomplete" />{" "}
                          Incomplete (excl.)
                        </span>
                      </div>
                      <span className="ml-auto text-fg-subtle">
                        Click any colored day cell to inspect its stories, reels
                        &amp; posts
                      </span>
                    </div>

                    {filteredLeaderboard.length === 0 ? (
                      <div className="card-surface px-6 py-12 text-center text-xs text-fg-muted">
                        No pages match your current filters for{" "}
                        {histData.cycle.label}.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        {filteredLeaderboard.map((row) => (
                          <div
                            key={row.page_key}
                            className="card-surface space-y-3 p-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <RankBadge rank={row.rank} />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[13.5px] font-semibold text-fg">
                                      {row.city_name}
                                    </span>
                                    <span className="text-xs font-bold tabular-nums text-primary-light">
                                      {formatPct(row.compliance_rate)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11.5px] text-fg-muted">
                                    <span className="font-medium text-fg">
                                      {row.owner_label}
                                    </span>
                                    {row.username ? ` · @${row.username}` : ""}
                                  </p>
                                  <p className="mt-0.5 text-[11px] tabular-nums text-fg-subtle">
                                    {row.complete_days} complete &middot;{" "}
                                    {row.partial_days} partial &middot;{" "}
                                    {row.missed_days} missed
                                    {row.incomplete_days > 0
                                      ? ` · ${row.incomplete_days} incomplete`
                                      : ""}{" "}
                                    &middot; {row.stories_shared} Stories &middot;{" "}
                                    {row.reels_published} Reels
                                  </p>
                                </div>
                              </div>
                              <MonthlyTierBadge level={row.level} />
                            </div>

                            {/* 01..31 Day Grid matching /history */}
                            <div className="grid grid-cols-7 gap-1.5 p-0.5 sm:grid-cols-11">
                              {visibleCalendarDates.map((dk) => {
                                const rec = logLookup.get(
                                  `${row.page_key}:${dk}`
                                );
                                const dayNum = dk.slice(8);
                                const isSelected =
                                  selectedDay?.pageKey === row.page_key &&
                                  selectedDay?.date === dk;
                                const statusMatches =
                                  !histStatusFilter ||
                                  (rec && rec.status === histStatusFilter);

                                if (!rec || !statusMatches) {
                                  return (
                                    <div
                                      key={dk}
                                      title={
                                        rec
                                          ? `${dk}: ${rec.status} (filtered)`
                                          : `${dk}: No locked record`
                                      }
                                      className="flex h-8 items-center justify-center rounded-lg border border-border bg-surface-2-dim text-[11px] tabular-nums text-fg-faint"
                                    >
                                      {dayNum}
                                    </div>
                                  );
                                }
                                return (
                                  <button
                                    key={dk}
                                    type="button"
                                    onClick={() => openDayDrawer(rec)}
                                    title={`${dk}: ${rec.status} (${rec.stories_count}/${rec.story_min} stories, ${rec.reels_count}/${rec.reel_min} reels)`}
                                    className={`flex h-8 items-center justify-center rounded-lg text-[11px] font-semibold tabular-nums transition-all duration-150 ${CELL_COLORS[rec.status]} ${
                                      isSelected
                                        ? "glow-border glow-3 ring-2 ring-primary"
                                        : CELL_GLOWS[rec.status]
                                    }`}
                                  >
                                    {dayNum}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* ======================================================
                    SUB-VIEW B: DAILY TABLE (All Day Logs + Inspect Drawer)
                    ====================================================== */}
                {historySubView === "table" && (
                  <div className="card-surface overflow-hidden">
                    <div className="glow-edge-b flex items-center justify-between border-b border-border bg-surface-2 px-5 py-3">
                      <div className="flex items-center gap-2">
                        <Table2 className="h-4 w-4 text-primary-light" />
                        <h2 className="text-xs font-bold uppercase tracking-wider text-fg">
                          Daily Activity Logs &mdash; {histData.cycle.label}
                        </h2>
                      </div>
                      <span className="text-[11px] font-medium tabular-nums text-fg-muted">
                        {filteredLogs.length}{" "}
                        {filteredLogs.length === 1 ? "record" : "records"}
                      </span>
                    </div>

                    {filteredLogs.length === 0 ? (
                      <div className="px-6 py-12 text-center text-xs text-fg-muted">
                        No daily logs match these filters for{" "}
                        {histData.cycle.label}.
                      </div>
                    ) : (
                      <>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[13px]">
                            <thead>
                              <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                                {(
                                  [
                                    { key: "date", label: "Date", align: "left" },
                                    {
                                      key: "city_name",
                                      label: "Page & Handler",
                                      align: "left",
                                    },
                                    {
                                      key: "status",
                                      label: "Status",
                                      align: "left",
                                    },
                                    {
                                      key: "stories_count",
                                      label: "Stories",
                                      align: "right",
                                    },
                                    {
                                      key: "reels_count",
                                      label: "Reels",
                                      align: "right",
                                    },
                                  ] as const
                                ).map((col) => (
                                  <th
                                    key={col.key}
                                    className={`px-4 py-2.5 ${
                                      col.align === "right" ? "text-right" : ""
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleTableSort(col.key)}
                                      className="inline-flex items-center gap-1 hover:text-fg"
                                    >
                                      {col.label}
                                      <ArrowUpDown className="h-3 w-3" />
                                    </button>
                                  </th>
                                ))}
                                <th className="px-4 py-2.5 text-right">
                                  Posts / Carousels
                                </th>
                                <th className="px-4 py-2.5">
                                  Live Content Links
                                </th>
                                <th className="px-4 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      toggleTableSort("daily_work_pct")
                                    }
                                    className="inline-flex items-center gap-1 hover:text-fg"
                                  >
                                    Work %
                                    <ArrowUpDown className="h-3 w-3" />
                                  </button>
                                </th>
                                <th className="px-4 py-2.5 text-right">
                                  Details
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border bg-surface">
                              {filteredLogs.slice(0, logLimit).map((log) => (
                                <tr
                                  key={log.id}
                                  className="transition-colors duration-150 hover:bg-surface-3"
                                >
                                  <td className="px-4 py-2.5 font-mono text-xs font-semibold tabular-nums text-fg whitespace-nowrap">
                                    {log.date}
                                  </td>
                                  <td className="px-4 py-2.5">
                                    <div className="font-semibold text-fg">
                                      {log.city_name}
                                    </div>
                                    <div className="text-[11px] text-fg-muted">
                                      {log.owner_label}
                                      {log.username
                                        ? ` · @${log.username}`
                                        : ""}
                                    </div>
                                  </td>
                                  <td className="px-4 py-2.5">
                                    <LogStatusChip status={log.status} />
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-fg">
                                    {log.stories_count}/{log.story_min}
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-fg">
                                    {log.reels_count}/{log.reel_min}
                                  </td>
                                  <td className="px-4 py-2.5 text-right tabular-nums text-fg-muted">
                                    {log.posts_count}
                                  </td>
                                  <td className="px-4 py-2.5">
                                    <ContentLinkChips
                                      links={log.content_links}
                                    />
                                  </td>
                                  <td className="px-4 py-2.5 text-right font-bold tabular-nums text-fg">
                                    {log.daily_work_pct}%
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() => openDayDrawer(log)}
                                      className="btn-secondary-dark rounded-lg px-2.5 py-1 text-xs font-medium"
                                    >
                                      Inspect
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {filteredLogs.length > logLimit && (
                          <div className="glow-edge-t flex justify-center border-t border-border bg-surface-2 px-4 py-3">
                            <button
                              type="button"
                              onClick={() => setLogLimit((prev) => prev + 60)}
                              className="btn-secondary-dark rounded-lg px-4 py-1.5 text-xs font-semibold"
                            >
                              Load More Logs ({filteredLogs.length - logLimit}{" "}
                              remaining)
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* ======================================================
                    SUB-VIEW C: MONTHLY SUMMARY (Top 3 Podium + Rankings)
                    ====================================================== */}
                {historySubView === "summary" && (
                  <div className="space-y-4">
                    {/* Top 3 Monthly Performers Podium */}
                    {podium.length > 0 && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        {podium.map((row) => (
                          <div
                            key={row.page_key}
                            className="card-kpi relative overflow-hidden p-4"
                          >
                            <div
                              aria-hidden="true"
                              className="ig-gradient-line absolute inset-x-0 top-0 h-[2px] opacity-85"
                            />
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <RankBadge rank={row.rank} />
                                <div className="min-w-0">
                                  <div className="truncate font-display text-sm font-bold text-fg">
                                    {row.city_name}
                                  </div>
                                  <div className="truncate text-xs text-fg-muted">
                                    {row.owner_label}
                                    {row.username ? ` · @${row.username}` : ""}
                                  </div>
                                </div>
                              </div>
                              <MonthlyTierBadge level={row.level} />
                            </div>

                            <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-lg border border-border bg-surface-2 p-2.5 text-center">
                              <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                                  Compliance
                                </div>
                                <div className="mt-0.5 text-sm font-bold tabular-nums text-fg">
                                  {formatPct(row.compliance_rate)}
                                </div>
                                <div className="text-[10px] tabular-nums text-fg-muted">
                                  {row.complete_days}/{row.countable_days}d met
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                                  Content
                                </div>
                                <div className="mt-0.5 text-sm font-bold tabular-nums text-fg">
                                  {row.reels_published} Reels
                                </div>
                                <div className="text-[10px] tabular-nums text-fg-muted">
                                  {row.stories_shared} Stories
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                                  Mo. Views
                                </div>
                                <div className="mt-0.5 text-sm font-bold tabular-nums text-fg">
                                  {formatCompact(row.monthly_views)}
                                </div>
                                <div className="text-[10px] tabular-nums text-fg-muted">
                                  {row.followers_gained !== null
                                    ? `${row.followers_gained >= 0 ? "+" : ""}${formatCompact(row.followers_gained)} fol.`
                                    : histData.cycle.label}
                                </div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Full Sortable Monthly Summary Leaderboard */}
                    <div className="card-surface overflow-hidden">
                      <div className="glow-edge-b flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-5 py-3">
                        <div className="flex items-center gap-2">
                          <Award className="h-4 w-4 text-primary-light" />
                          <h2 className="text-xs font-bold uppercase tracking-wider text-fg">
                            Monthly Summary &amp; Rankings &mdash;{" "}
                            {histData.cycle.label}
                          </h2>
                        </div>
                        <div className="text-[11px] text-fg-muted">
                          <strong className="text-success">Tier S ≥90%</strong>{" "}
                          &middot;{" "}
                          <strong className="text-primary-light">
                            Tier A ≥80%
                          </strong>{" "}
                          &middot;{" "}
                          <strong className="text-warning">
                            Tier B 60–79%
                          </strong>{" "}
                          &middot;{" "}
                          <strong className="text-danger">Tier C &lt;60%</strong>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-[13px]">
                          <thead>
                            <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                              <th className="w-14 px-3.5 py-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleSummarySort("rank")}
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Rank
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3.5 py-2.5">
                                <button
                                  type="button"
                                  onClick={() => toggleSummarySort("city_name")}
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Page &amp; Handler
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3.5 py-2.5">Monthly Level</th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("complete_days")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Complete
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("partial_days")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Partial
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("missed_days")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Missed
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("incomplete_days")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Incomplete
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="w-36 px-3.5 py-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("compliance_rate")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Completion %
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("stories_shared")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Stories
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("reels_published")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Reels
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                              <th className="px-3.5 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleSummarySort("monthly_views")
                                  }
                                  className="inline-flex items-center gap-1 hover:text-fg"
                                >
                                  Mo. Views
                                  <ArrowUpDown className="h-3 w-3" />
                                </button>
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border bg-surface">
                            {filteredLeaderboard.map((row) => (
                              <tr
                                key={row.page_key}
                                className="transition-colors duration-150 hover:bg-surface-3"
                              >
                                <td className="px-3.5 py-3">
                                  <RankBadge rank={row.rank} />
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="font-semibold text-fg">
                                    {row.city_name}
                                  </div>
                                  <div className="text-[11px] text-fg-muted">
                                    {row.owner_label}
                                    {row.username ? ` · @${row.username}` : ""}
                                  </div>
                                </td>
                                <td className="px-3.5 py-3">
                                  <MonthlyTierBadge level={row.level} />
                                </td>
                                <td className="px-3 py-3 text-right font-semibold tabular-nums text-success">
                                  {row.complete_days}
                                </td>
                                <td className="px-3 py-3 text-right tabular-nums text-warning">
                                  {row.partial_days}
                                </td>
                                <td className="px-3 py-3 text-right font-semibold tabular-nums text-danger">
                                  {row.missed_days}
                                </td>
                                <td className="px-3 py-3 text-right tabular-nums text-incomplete">
                                  {row.incomplete_days}
                                </td>
                                <td className="px-3.5 py-3">
                                  <div className="text-xs font-bold tabular-nums text-fg">
                                    {formatPct(row.compliance_rate)}
                                  </div>
                                  <div className="mt-1">
                                    <ProgressBar
                                      current={row.compliance_rate ?? 0}
                                      target={100}
                                      showFraction={false}
                                      tone={
                                        (row.compliance_rate ?? 0) >= 80
                                          ? "success"
                                          : (row.compliance_rate ?? 0) >= 60
                                            ? "warning"
                                            : "danger"
                                      }
                                    />
                                  </div>
                                </td>
                                <td className="px-3 py-3 text-right tabular-nums text-fg">
                                  {formatNumber(row.stories_shared)}
                                </td>
                                <td className="px-3 py-3 text-right font-semibold tabular-nums text-fg">
                                  {formatNumber(row.reels_published)}
                                </td>
                                <td className="px-3.5 py-3 text-right font-semibold tabular-nums text-fg">
                                  {formatCompact(row.monthly_views)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </main>

      {/* Interactive Day Stories, Reels & Posts Inspection Drawer */}
      <ModalDrawer
        open={Boolean(selectedDay)}
        onClose={() => setSelectedDay(null)}
        title={
          selectedDay
            ? `${selectedDay.cityName} — ${selectedDay.date}`
            : ""
        }
        subtitle={
          selectedDay
            ? `${selectedDay.ownerLabel} · ${selectedDay.record.stories_count}/${selectedDay.record.story_min} Stories · ${selectedDay.record.reels_count}/${selectedDay.record.reel_min} Reels · ${selectedDay.record.status.toUpperCase()}`
            : undefined
        }
      >
        {dayDetailLoading || !dayDetail ? (
          <div className="py-10 text-center text-[13px] text-fg-muted">
            Loading stories, reels &amp; posts...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Reels */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Reels ({dayDetail.reels.length})
              </h3>
              {dayDetail.reels.length === 0 ? (
                <p className="text-xs text-fg-muted">
                  No reels published on this date.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {dayDetail.reels.map((r) => (
                    <div
                      key={r.id}
                      className="glow-border glow-1 space-y-1.5 rounded-lg border border-border bg-surface p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-fg">
                          {formatDateTimeShort(r.posted_at, dayDetail.timezone)}
                        </span>
                        {r.permalink && (
                          <a
                            href={r.permalink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-primary-light hover:underline"
                          >
                            Open Reel <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      <p className="text-fg-muted">
                        {r.caption || "(No caption)"}
                      </p>
                      <div className="flex flex-wrap gap-4 text-[11px] tabular-nums text-fg-subtle">
                        <span>Views: {formatNumber(r.views)}</span>
                        <span>Reach: {formatNumber(r.reach)}</span>
                        <span>Likes: {formatNumber(r.likes)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Carousels & Posts */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Carousels &amp; Posts ({dayDetail.posts.length})
              </h3>
              {dayDetail.posts.length === 0 ? (
                <p className="text-xs text-fg-muted">
                  No Carousels or Posts published on this date.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {dayDetail.posts.map((p) => {
                    const label =
                      p.content_kind === "carousel" ? "Carousel" : "Post";
                    return (
                      <div
                        key={p.id}
                        className="glow-border glow-1 space-y-1.5 rounded-lg border border-border bg-surface p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded border border-info-border bg-info-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                              {label}
                            </span>
                            <span className="font-medium text-fg">
                              {formatDateTimeShort(
                                p.posted_at,
                                dayDetail.timezone
                              )}
                            </span>
                          </div>
                          {p.permalink && (
                            <a
                              href={p.permalink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-info hover:underline"
                            >
                              Open {label} <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <p className="text-fg-muted">
                          {p.caption || "(No caption)"}
                        </p>
                        <div className="flex flex-wrap gap-4 text-[11px] tabular-nums text-fg-subtle">
                          <span>Views: {formatNumber(p.views)}</span>
                          <span>Reach: {formatNumber(p.reach)}</span>
                          <span>Likes: {formatNumber(p.likes)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Stories Archived */}
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Stories Archived ({dayDetail.stories.length})
              </h3>
              {dayDetail.stories.length === 0 ? (
                <p className="text-xs text-fg-muted">
                  No stories recorded on this date.
                </p>
              ) : (
                <div className="glow-border glow-1 divide-y divide-border rounded-lg border border-border bg-surface">
                  {dayDetail.stories.map((s) => (
                    <div
                      key={s.index}
                      className="flex items-center justify-between px-3.5 py-2.5 text-xs"
                    >
                      <span className="font-medium text-fg">
                        Story #{s.index}
                      </span>
                      <span className="tabular-nums text-fg-muted">
                        {formatDateTimeShort(s.posted_at, dayDetail.timezone)}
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

export default function CompanyBoardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-bg text-xs text-fg-muted">
          Loading ClubX Company Live Board...
        </div>
      }
    >
      <CompanyBoardContent />
    </Suspense>
  );
}
