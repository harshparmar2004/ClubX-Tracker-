"use client";

import {
  AlertCircle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileDown,
  Film,
  Filter,
  Images,
  Link2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  TrendingUp,
  X,
  XCircle,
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
import { exportDailyFleetPdf } from "@/lib/pdf/executive-pdf";
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientCache,
  setCachedJson,
} from "@/lib/cache/client-cache";
import type { ContentKind, DailyStatus, PageStatus, Story } from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatDateTimeShort,
  formatNumber,
  formatPct,
  formatRelativeTime,
} from "@/lib/format";
import {
  formatPostsCarouselsSummary,
  getContentKindLabel,
} from "@/lib/metrics/media";
import { buildDailyBehindReport } from "@/lib/format-report";
import { addDaysToDateKey, formatHourLabel12h } from "@/lib/metrics/timezone";

interface TrackerRow {
  page_id: string;
  city_name: string;
  owner_label: string;
  username: string | null;
  account_status: PageStatus;
  last_sync_at: string | null;
  date: string;
  stories_count: number;
  reels_count: number;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  story_min: number;
  reel_min: number;
  post_min?: number;
  stories_short: number;
  reels_short: number;
  stories_done: boolean;
  reels_done: boolean;
  reel_views_that_day: number | null;
  reels?: DayReelLinkItem[];
  posts?: DayReelLinkItem[];
  status: DailyStatus;
  locked_at: string | null;
  is_behind: boolean;
  recent_7d: Array<{ date: string; status: DailyStatus | null }>;
  cycle_reel_views: number | null;
  cycle_views_gained: number | null;
  cycle_reels_count: number;
  cycle_posts_count?: number;
  cycle_completion_pct: number | null;
  monthly_views_target: number | null;
  target_progress_pct: number | null;
  projected_cycle_views: number | null;
}

interface DailyTrackerData {
  dateKey: string;
  todayKey: string;
  isToday: boolean;
  timezone: string;
  dailyCutoffHour?: number;
  managerReviewTime?: string;
  graceHours: number;
  defaultStoryMin?: number;
  defaultReelMin?: number;
  dayWindow: {
    phase?: "open" | "auto_refresh" | "closed";
    startIso: string;
    autoRefreshStartIso?: string;
    deadlineIso: string;
    lockIso: string;
    msUntilAutoRefresh?: number;
    msUntilDeadline: number;
    inAutoRefreshWindow?: boolean;
    cutoffPassed?: boolean;
  };
  cycle: {
    label: string;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
    fleetCycleReelViews: number | null;
    fleetCycleViewsGained: number | null;
  };
  isAdmin: boolean;
  counts: {
    total: number;
    complete: number;
    partial: number;
    missed: number;
    incomplete: number;
    storiesDone: number;
    reelsDone: number;
    totalStories: number;
    totalStoriesTarget: number;
    totalReels: number;
    totalReelsTarget: number;
    totalPosts?: number;
    totalCarousels?: number;
    totalSinglePosts?: number;
  };
  rows: TrackerRow[];
}

interface SyncJobState {
  jobId: string | null;
  status: "idle" | "running" | "completed" | "failed";
  mode: "daily_live" | "full";
  triggeredBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastSyncedAt: string | null;
  elapsedMs: number;
  durationMs: number | null;
  totalPages: number;
  completedPages: number;
  succeeded: number;
  failed: number;
  storiesNewTotal: number;
  reelsSnapshottedTotal: number;
  activeCities: string[];
  failures: Array<{ pageId: string; cityName: string; error: string }>;
  warnings: Array<{ pageId: string; cityName: string; warning: string }>;
  cooldownSeconds: number;
  cooldownRemainingSeconds: number;
  percent: number;
}

type StatusTab =
  | "all"
  | "behind"
  | "complete"
  | "partial"
  | "missed"
  | "incomplete"
  | "stories_short"
  | "reels_short";

type SortField =
  | "city_name"
  | "stories_count"
  | "reels_count"
  | "status"
  | "daily_work_pct"
  | "cycle_reel_views";

const STATUS_ORDER: Record<DailyStatus, number> = {
  missed: 0,
  partial: 1,
  incomplete: 2,
  complete: 3,
};

const ROW_EDGE_COLOR: Record<DailyStatus, string> = {
  complete: "border-l-success",
  partial: "border-l-warning",
  missed: "border-l-danger",
  incomplete: "border-l-incomplete",
};

function computeDailyWork(row: TrackerRow): {
  pct: number | null;
  done: number;
  total: number;
  last7Done: number;
  last7Countable: number;
} {
  const total = row.story_min + row.reel_min;
  const done =
    Math.min(row.stories_count, row.story_min) +
    Math.min(row.reels_count, row.reel_min);
  const pct =
    row.status === "incomplete"
      ? null
      : total > 0
        ? Math.round((done / total) * 100)
        : 100;

  let last7Done = 0;
  let last7Countable = 0;
  for (const d of row.recent_7d ?? []) {
    if (!d.status || d.status === "incomplete") continue;
    last7Countable++;
    if (d.status === "complete") last7Done++;
  }

  return { pct, done, total, last7Done, last7Countable };
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return "Passed";
  const totalMins = Math.floor(ms / 60_000);
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `${hrs}h ${mins}m left`;
}

export default function DailyTrackerPage() {
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [data, setData] = useState<DailyTrackerData | null>(() =>
    getCachedJson<DailyTrackerData>("/api/daily-tracker")
  );
  const [statusTab, setStatusTab] = useState<StatusTab>("all");
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [pagePickerSearch, setPagePickerSearch] = useState("");
  const [sortField, setSortField] = useState<SortField>("status");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [viewsMetricMode, setViewsMetricMode] = useState<"cycle" | "gained">(
    "cycle"
  );

  const [backfillingId, setBackfillingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [copiedBehind, setCopiedBehind] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [fleetSync, setFleetSync] = useState<SyncJobState | null>(null);
  const [syncBannerDismissedJobId, setSyncBannerDismissedJobId] = useState<string | null>(null);
  const [syncCooldownNotice, setSyncCooldownNotice] = useState<string | null>(null);
  const [startingFleetSync, setStartingFleetSync] = useState(false);
  const prevSyncStatusRef = useRef<SyncJobState["status"] | null>(null);
  const [drawerRow, setDrawerRow] = useState<TrackerRow | null>(null);
  const [drawerItems, setDrawerItems] = useState<{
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
      comments: number | null;
      shares: number | null;
      saved: number | null;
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
      comments: number | null;
      shares: number | null;
      saved: number | null;
    }>;
  } | null>(null);

  const pickerRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPagePickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const load = useCallback(async (date?: string, force = false) => {
    const seq = ++loadSeqRef.current;
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    const url = `/api/daily-tracker${qs}`;
    if (!force) {
      const cached = getCachedJson<DailyTrackerData>(url);
      if (cached && Array.isArray(cached.rows)) {
        setData(cached);
      }
    }
    try {
      const d = await fetchJsonCached<Partial<DailyTrackerData>>(url, {
        force,
        staleMs: 25_000,
      });
      if (seq !== loadSeqRef.current) return;
      if (!d || !Array.isArray(d.rows)) return;
      const typed = d as DailyTrackerData;
      setData(typed);
      // Mirror under canonical & explicit date keys so switching dates or tabs always hits cache
      if (typed.dateKey) {
        setCachedJson(`/api/daily-tracker?date=${encodeURIComponent(typed.dateKey)}`, typed);
        if (typed.isToday) {
          setCachedJson("/api/daily-tracker", typed);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    }
  }, []);

  const fetchFleetSyncStatus = useCallback(
    async (force = false): Promise<SyncJobState | null> => {
      try {
        const st = await fetchJsonCached<SyncJobState>("/api/sync-all", {
          force,
          staleMs: 5_000,
        });
        setFleetSync(st);
        return st;
      } catch {
        return null;
      }
    },
    []
  );

  useEffect(() => {
    load(selectedDate || undefined, false);
  }, [selectedDate, load]);

  // Between 10:00 PM and 10:30 PM IST (final auto-refresh window), refresh Today automatically
  // every 30s (and sync status) so live uploads appear hands-free right up to the 10:30 PM lock.
  const isTodayAutoRefreshWindow = Boolean(
    data?.isToday && data?.dayWindow?.inAutoRefreshWindow
  );
  const isTodayBeforeClose = Boolean(
    data?.isToday && !data?.dayWindow?.cutoffPassed
  );
  useEffect(() => {
    if (!isTodayAutoRefreshWindow) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      invalidateClientCache("/api/daily-tracker");
      void load(selectedDate || undefined, true);
      void fetchFleetSyncStatus();
    }, 30_000);
    return () => clearInterval(id);
  }, [isTodayAutoRefreshWindow, load, selectedDate, fetchFleetSyncStatus]);

  // Auto-transition UI right when the clock crosses 10:00 PM (auto-refresh start) or 10:30 PM (hard deadline)
  const nextBoundaryMs = data?.isToday
    ? data.dayWindow?.inAutoRefreshWindow
      ? data.dayWindow.msUntilDeadline
      : !data.dayWindow?.cutoffPassed &&
          (data.dayWindow?.msUntilAutoRefresh ?? 0) > 0
        ? data.dayWindow.msUntilAutoRefresh
        : 0
    : 0;
  useEffect(() => {
    if (!isTodayBeforeClose || !nextBoundaryMs || nextBoundaryMs > 4 * 3_600_000) {
      return;
    }
    const timer = setTimeout(() => {
      invalidateClientCache("/api/daily-tracker");
      void load(selectedDate || undefined, true);
      void fetchFleetSyncStatus();
    }, nextBoundaryMs + 1500);
    return () => clearTimeout(timer);
  }, [isTodayBeforeClose, nextBoundaryMs, load, selectedDate, fetchFleetSyncStatus]);

  // Load initial sync state on mount (auto-attaches if a sync is already running)
  useEffect(() => {
    void fetchFleetSyncStatus();
  }, [fetchFleetSyncStatus]);

  // Poll every 1s while a fleet sync is running; auto-reload tracker rows the moment it finishes
  useEffect(() => {
    const prev = prevSyncStatusRef.current;
    const curr = fleetSync?.status ?? null;
    prevSyncStatusRef.current = curr;

    if (prev === "running" && (curr === "completed" || curr === "failed")) {
      invalidateClientCache();
      void load(selectedDate || undefined, true);
    }

    if (curr !== "running") return;
    const id = setInterval(() => {
      void fetchFleetSyncStatus(true);
    }, 1000);
    return () => clearInterval(id);
  }, [fleetSync?.status, fetchFleetSyncStatus, load, selectedDate]);

  const hasActiveCooldown = (fleetSync?.cooldownRemainingSeconds ?? 0) > 0;

  // Tick down the visual 60s cooldown badge smoothly every second
  useEffect(() => {
    if (!hasActiveCooldown) return;
    const id = setInterval(() => {
      setFleetSync((prev) =>
        prev && prev.cooldownRemainingSeconds > 0
          ? {
              ...prev,
              cooldownRemainingSeconds: Math.max(
                0,
                prev.cooldownRemainingSeconds - 1
              ),
            }
          : prev
      );
    }, 1000);
    return () => clearInterval(id);
  }, [hasActiveCooldown]);

  const handleStartLiveSync = async (force = false) => {
    setStartingFleetSync(true);
    setSyncCooldownNotice(null);
    setSyncBannerDismissedJobId(null);
    try {
      const res = await fetch("/api/sync-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "daily_live", force }),
      });
      const payload = (await res.json().catch(() => ({}))) as SyncJobState & {
        error?: string;
        cooldownActive?: boolean;
      };
      if (res.status === 429 && payload.cooldownActive) {
        setFleetSync(payload);
        setSyncCooldownNotice(
          payload.error ||
            `Just synced — wait ${payload.cooldownRemainingSeconds}s or force refresh.`
        );
        return;
      }
      if (!res.ok) {
        setSyncCooldownNotice(payload.error || "Unable to start live sync.");
        return;
      }
      setFleetSync(payload);
      // If 0 connected pages finished synchronously, refresh table right away
      if (payload.status !== "running") {
        await load(selectedDate || undefined);
      }
    } catch {
      setSyncCooldownNotice("Network error starting live sync. Try again.");
    } finally {
      setStartingFleetSync(false);
    }
  };

  // Reset pagination when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [statusTab, search, ownerFilter, selectedPageIds, pageSize]);

  const openDayDetail = async (row: TrackerRow) => {
    setDrawerRow(row);
    setDrawerItems(null);
    const res = await fetch(
      `/api/daily-tracker?date=${encodeURIComponent(row.date)}&detailPageId=${encodeURIComponent(row.page_id)}`
    );
    const d = await res.json();
    setDrawerItems({
      stories: d.stories || [],
      reels: d.reels || [],
      posts: d.posts || [],
    });
  };

  const handleBackfill = async (row: TrackerRow) => {
    setBackfillingId(row.page_id);
    try {
      await fetch("/api/backfill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageId: row.page_id, date: row.date }),
      });
      await load(selectedDate);
    } finally {
      setBackfillingId(null);
    }
  };

  const handleSyncNow = async (row: TrackerRow) => {
    setSyncingId(row.page_id);
    try {
      await fetch(`/api/pages/${row.page_id}/sync`, { method: "POST" });
      await load(selectedDate);
    } finally {
      setSyncingId(null);
    }
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "city_name" || field === "status" ? "asc" : "desc");
    }
  };

  const togglePageSelection = (pageId: string) => {
    setSelectedPageIds((prev) =>
      prev.includes(pageId)
        ? prev.filter((id) => id !== pageId)
        : [...prev, pageId]
    );
  };

  const clearAllFilters = () => {
    setStatusTab("all");
    setSearch("");
    setOwnerFilter("");
    setSelectedPageIds([]);
  };

  const owners = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const r of data.rows) {
      if (r.owner_label) set.add(r.owner_label);
    }
    return Array.from(set).sort();
  }, [data]);

  const pickerCandidates = useMemo(() => {
    if (!data) return [];
    const q = pagePickerSearch.trim().toLowerCase();
    return data.rows.filter(
      (r) =>
        !q ||
        r.city_name.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q) ||
        r.owner_label.toLowerCase().includes(q)
    );
  }, [data, pagePickerSearch]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();

    const list = data.rows.filter((r) => {
      if (selectedPageIds.length > 0 && !selectedPageIds.includes(r.page_id)) {
        return false;
      }
      if (ownerFilter && r.owner_label !== ownerFilter) {
        return false;
      }
      if (statusTab === "behind" && !r.is_behind) return false;
      if (statusTab === "stories_short" && r.stories_done) return false;
      if (statusTab === "reels_short" && r.reels_done) return false;
      if (
        ["complete", "partial", "missed", "incomplete"].includes(statusTab) &&
        r.status !== statusTab
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.city_name.toLowerCase().includes(q) ||
        (r.username || "").toLowerCase().includes(q) ||
        r.owner_label.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortField === "city_name") {
        return a.city_name.localeCompare(b.city_name) * dir;
      }
      if (sortField === "status") {
        const diff = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
        if (diff !== 0) return diff * dir;
        return a.city_name.localeCompare(b.city_name);
      }
      if (sortField === "stories_count") {
        return (a.stories_count - b.stories_count) * dir;
      }
      if (sortField === "reels_count") {
        return (a.reels_count - b.reels_count) * dir;
      }
      if (sortField === "daily_work_pct") {
        return (
          ((computeDailyWork(a).pct ?? -1) - (computeDailyWork(b).pct ?? -1)) *
          dir
        );
      }
      const va =
        viewsMetricMode === "cycle"
          ? (a.cycle_reel_views ?? -1)
          : (a.cycle_views_gained ?? -1);
      const vb =
        viewsMetricMode === "cycle"
          ? (b.cycle_reel_views ?? -1)
          : (b.cycle_views_gained ?? -1);
      return (va - vb) * dir;
    });
  }, [
    data,
    selectedPageIds,
    ownerFilter,
    statusTab,
    search,
    sortField,
    sortDir,
    viewsMetricMode,
  ]);

  // Scoped metrics reflecting currently filtered pages (super useful for 50+ pages!)
  const scopedStats = useMemo(() => {
    const complete = filteredRows.filter((r) => r.status === "complete").length;
    const partial = filteredRows.filter((r) => r.status === "partial").length;
    const missed = filteredRows.filter((r) => r.status === "missed").length;
    const incomplete = filteredRows.filter(
      (r) => r.status === "incomplete"
    ).length;
    const storiesPosted = filteredRows.reduce((s, r) => s + r.stories_count, 0);
    const storiesTarget = filteredRows.reduce((s, r) => s + r.story_min, 0);
    const reelsPosted = filteredRows.reduce((s, r) => s + r.reels_count, 0);
    const reelsTarget = filteredRows.reduce((s, r) => s + r.reel_min, 0);

    let cycleViewsSum = 0;
    let hasCycleViews = false;
    let gainedViewsSum = 0;
    let hasGainedViews = false;
    let totalCycleReels = 0;

    for (const r of filteredRows) {
      totalCycleReels += r.cycle_reels_count;
      if (r.cycle_reel_views !== null) {
        cycleViewsSum += r.cycle_reel_views;
        hasCycleViews = true;
      }
      if (r.cycle_views_gained !== null) {
        gainedViewsSum += r.cycle_views_gained;
        hasGainedViews = true;
      }
    }

    const avgPerReel =
      hasCycleViews && totalCycleReels > 0
        ? Math.round(cycleViewsSum / totalCycleReels)
        : null;

    return {
      total: filteredRows.length,
      complete,
      partial,
      missed,
      incomplete,
      storiesPosted,
      storiesTarget,
      reelsPosted,
      reelsTarget,
      cycleViews: hasCycleViews ? cycleViewsSum : null,
      gainedViews: hasGainedViews ? gainedViewsSum : null,
      totalCycleReels,
      avgPerReel,
    };
  }, [filteredRows]);

  const handleExportCsv = () => {
    if (!data) return;
    const maxReels = Math.max(
      2,
      ...filteredRows.map((r) => r.reels?.length ?? 0)
    );
    const maxPosts = Math.max(
      1,
      ...filteredRows.map((r) => r.posts?.length ?? 0)
    );
    const reelHeaders = Array.from(
      { length: maxReels },
      (_, i) => `Reel ${i + 1} Link`
    );
    const postHeaders = Array.from(
      { length: maxPosts },
      (_, i) => `Feed Post ${i + 1} Link`
    );
    const headers = [
      "Date",
      "City Page",
      "Handle",
      "Handler",
      "Status",
      "Daily Execution %",
      "Stories",
      "Story Min",
      "Stories Short",
      "Reels",
      "Reel Min",
      "Reels Short",
      "Carousels",
      "Photo Posts",
      ...reelHeaders,
      ...postHeaders,
      `Monthly Reels (${data.cycle.label})`,
      `Monthly Views (${data.cycle.label})`,
    ];
    let totalCarousels = 0;
    let totalSinglePosts = 0;
    const lines = filteredRows.map((r) => {
      const work = computeDailyWork(r);
      const carCount = r.carousels_count ?? 0;
      const postCount = r.single_posts_count ?? 0;
      totalCarousels += carCount;
      totalSinglePosts += postCount;
      const reelUrls = Array.from(
        { length: maxReels },
        (_, i) => r.reels?.[i]?.permalink ?? ""
      );
      const postUrls = Array.from(
        { length: maxPosts },
        (_, i) => r.posts?.[i]?.permalink ?? ""
      );
      return [
        r.date,
        r.city_name,
        r.username ? `@${r.username}` : "",
        r.owner_label,
        r.status.toUpperCase(),
        work.pct !== null ? `${work.pct}%` : "",
        r.stories_count,
        r.story_min,
        r.stories_short,
        r.reels_count,
        r.reel_min,
        r.reels_short,
        carCount,
        postCount,
        ...reelUrls,
        ...postUrls,
        r.cycle_reels_count,
        r.cycle_reel_views ?? "",
      ];
    });
    const fleetWorkDenom = scopedStats.storiesTarget + scopedStats.reelsTarget;
    const fleetWorkPct =
      fleetWorkDenom > 0
        ? Math.round(
            ((filteredRows.reduce(
              (s, r) => s + Math.min(r.stories_count, r.story_min),
              0
            ) +
              filteredRows.reduce(
                (s, r) => s + Math.min(r.reels_count, r.reel_min),
                0
              )) /
              fleetWorkDenom) *
              100
          )
        : 0;
    const summaryRow = [
      data.dateKey,
      `Fleet Total (${filteredRows.length} pages)`,
      "",
      "",
      `${scopedStats.complete} Met`,
      `${fleetWorkPct}%`,
      scopedStats.storiesPosted,
      scopedStats.storiesTarget,
      Math.max(0, scopedStats.storiesTarget - scopedStats.storiesPosted),
      scopedStats.reelsPosted,
      scopedStats.reelsTarget,
      Math.max(0, scopedStats.reelsTarget - scopedStats.reelsPosted),
      totalCarousels,
      totalSinglePosts,
      ...Array.from({ length: maxReels + maxPosts }, () => ""),
      scopedStats.totalCycleReels,
      scopedStats.cycleViews ?? "",
    ];

    downloadCsv({
      filename: `clubx-tracker-daily-${data.dateKey}.csv`,
      headers,
      rows: lines,
      summaryRow,
      toastMessage: `Exported Daily Tracker CSV (${data.dateKey})`,
    });
  };

  const handleExportDailyPdf = async () => {
    if (!data) return;
    setExportingPdf(true);
    await exportDailyFleetPdf({
      dateKey: data.dateKey,
      timezone: data.timezone,
      cutoffLabel: formatHourLabel12h(data.managerReviewTime ?? "22:30"),
      cycleLabel: data.cycle.label,
      summary: {
        totalPages: scopedStats.total,
        complete: scopedStats.complete,
        partial: scopedStats.partial,
        missed: scopedStats.missed,
        storiesPosted: scopedStats.storiesPosted,
        storiesTarget: scopedStats.storiesTarget,
        reelsPosted: scopedStats.reelsPosted,
        reelsTarget: scopedStats.reelsTarget,
      },
      rows: filteredRows.map((r) => ({
        cityName: r.city_name,
        username: r.username,
        ownerLabel: r.owner_label,
        storiesCount: r.stories_count,
        storyMin: r.story_min,
        reelsCount: r.reels_count,
        reelMin: r.reel_min,
        carouselsCount: r.carousels_count ?? 0,
        singlePostsCount: r.single_posts_count ?? 0,
        workPct: computeDailyWork(r).pct,
        status: r.status,
        cycleViews: r.cycle_reel_views,
      })),
    });
    setExportingPdf(false);
  };

  const handleCopyBehindReport = async () => {
    if (!data) return;
    const text = buildDailyBehindReport({
      dateKey: data.dateKey,
      timezone: data.timezone,
      cutoffLabel: formatHourLabel12h(data.managerReviewTime ?? "22:30"),
      rows: filteredRows.map((r) => ({
        city_name: r.city_name,
        username: r.username,
        owner_label: r.owner_label,
        stories_count: r.stories_count,
        story_min: r.story_min,
        reels_count: r.reels_count,
        reel_min: r.reel_min,
        stories_short: r.stories_short,
        reels_short: r.reels_short,
        posts_count: r.posts_count,
        carousels_count: r.carousels_count,
        single_posts_count: r.single_posts_count,
        status: r.status,
      })),
    });
    const ok = await copyTextToClipboard(
      text,
      "Daily Behind report copied to clipboard"
    );
    if (ok) {
      setCopiedBehind(true);
      setTimeout(() => setCopiedBehind(false), 2200);
    }
  };

  if (!data) return <PageSkeleton />;

  const totalPagesCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const paginatedRows = filteredRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const hasFilters =
    statusTab !== "all" ||
    search.trim() !== "" ||
    ownerFilter !== "" ||
    selectedPageIds.length > 0;

  const storiesPct =
    scopedStats.storiesTarget > 0
      ? Math.round((scopedStats.storiesPosted / scopedStats.storiesTarget) * 100)
      : 0;
  const reelsPct =
    scopedStats.reelsTarget > 0
      ? Math.round((scopedStats.reelsPosted / scopedStats.reelsTarget) * 100)
      : 0;
  const metPct =
    scopedStats.total > 0
      ? Math.round((scopedStats.complete / scopedStats.total) * 100)
      : 0;

  return (
    <div className="space-y-4">
      {/* 1. Header + Deadline Status + Date Controls (unified 64px top navbar) */}
      <PageHeaderBar
        title="Daily Task Tracker"
        badges={
          data.isToday ? (
            data.dayWindow?.cutoffPassed ? (
              <span className="text-xs font-medium text-danger tabular-nums">
                (Deadline Closed · {formatHourLabel12h(data.managerReviewTime ?? "22:30")})
              </span>
            ) : data.dayWindow?.inAutoRefreshWindow ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-warning tabular-nums">
                <RefreshCw className="h-3 w-3 animate-spin" />
                (Auto-Refresh ·{" "}
                {data.dayWindow?.msUntilDeadline !== undefined
                  ? `${formatCountdown(data.dayWindow.msUntilDeadline)} to ${formatHourLabel12h(data.managerReviewTime ?? "22:30")}`
                  : formatHourLabel12h(data.managerReviewTime ?? "22:30")}
                )
              </span>
            ) : (
              <span className="text-xs font-medium text-fg-muted tabular-nums">
                (Deadline {formatHourLabel12h(data.managerReviewTime ?? "22:30")}
                {data.dayWindow?.msUntilDeadline !== undefined
                  ? ` · ${formatCountdown(data.dayWindow.msUntilDeadline)}`
                  : ""}
                )
              </span>
            )
          ) : (
            <span className="text-xs font-medium text-fg-muted">
              (Finalized Day)
            </span>
          )
        }
        subtitle={
          <>
            Daily Target:{" "}
            <span className="font-medium text-fg">
              {data.defaultStoryMin ?? 15} Stories &amp; {data.defaultReelMin ?? 2}{" "}
              {(data.defaultReelMin ?? 2) === 1 ? "Reel" : "Reels"}
            </span>
            <span className="mx-1.5 text-fg-subtle">&middot;</span>
            Window: 12:00 AM &ndash;{" "}
            {formatHourLabel12h(data.managerReviewTime ?? "22:30")}{" "}
            {data.timezone === "Asia/Kolkata" ? "IST" : data.timezone}
          </>
        }
        actions={
          <div className="flex items-center gap-2">
            {/* 1. Unified Seamless Date Stepper (single h-8 container) */}
            <div className="inline-flex h-8 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSelectedDate(addDaysToDateKey(data.dateKey, -1))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                aria-label="Previous day"
                title="Previous day"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <input
                type="date"
                max={data.todayKey}
                value={data.dateKey}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedDate(v === data.todayKey ? "" : v);
                }}
                aria-label="Select date"
                className="h-7 cursor-pointer rounded-md bg-transparent px-2 text-xs font-semibold tabular-nums text-fg focus:outline-none"
              />
              <span aria-hidden="true" className="h-4 w-px bg-border" />
              <button
                type="button"
                disabled={data.isToday}
                onClick={() => {
                  const next = addDaysToDateKey(data.dateKey, 1);
                  setSelectedDate(next >= data.todayKey ? "" : next);
                }}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-35"
                aria-label="Next day"
                title="Next day"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {!data.isToday && (
                <>
                  <span aria-hidden="true" className="h-4 w-px bg-border" />
                  <button
                    type="button"
                    onClick={() => setSelectedDate("")}
                    className="ml-0.5 inline-flex h-7 items-center rounded-md bg-primary-soft px-2 text-[11px] font-semibold text-primary-light transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
                  >
                    Today
                  </button>
                </>
              )}
            </div>

            {/* 2. Unified Secondary Utility Split-Bar (Copy Behind | CSV — exact h-8) */}
            <div className="inline-flex h-8 items-center divide-x divide-border overflow-hidden rounded-lg border border-border-strong bg-surface-2 text-xs">
              <button
                type="button"
                onClick={handleCopyBehindReport}
                title="Copy WhatsApp / Slack follow-up message listing every page behind target"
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
                    {scopedStats.partial + scopedStats.missed > 0 && (
                      <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded bg-warning-soft px-1 text-[10px] font-bold tabular-nums text-warning">
                        {scopedStats.partial + scopedStats.missed}
                      </span>
                    )}
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={exportingPdf}
                onClick={handleExportDailyPdf}
                title="Download Dark-Theme Daily Compliance PDF Report"
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown
                  className={`h-3.5 w-3.5 text-primary-light ${exportingPdf ? "animate-pulse" : ""}`}
                />
                <span>{exportingPdf ? "PDF..." : "PDF"}</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                title="Export Excel-safe daily checklist with live Reel & Feed Post links"
                className="inline-flex h-full items-center gap-1.5 px-2.5 font-semibold text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            </div>

            {/* 3. Primary Sync Live CTA (exact h-8) */}
            {data.isAdmin && (
              <button
                type="button"
                disabled={
                  startingFleetSync ||
                  fleetSync?.status === "running" ||
                  Boolean(data.isToday && data.dayWindow?.cutoffPassed)
                }
                onClick={() => handleStartLiveSync(false)}
                title={
                  data.isToday && data.dayWindow?.cutoffPassed
                    ? `Daily deadline (${formatHourLabel12h(data.managerReviewTime ?? "22:30")} IST) has passed. Today's tasks are locked and no further updates are accepted until 12:00 AM IST.`
                    : fleetSync?.lastSyncedAt
                      ? `Last synced ${formatRelativeTime(fleetSync.lastSyncedAt)} · Pulls live stories, new reels, and fresh views across all connected pages`
                      : "Pull live stories, new reels, and fresh views across all connected pages"
                }
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
                  data.isToday && data.dayWindow?.cutoffPassed
                    ? "btn-secondary-dark cursor-not-allowed opacity-60"
                    : "btn-primary-gradient"
                }`}
              >
                {data.isToday && data.dayWindow?.cutoffPassed ? (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    Closed at {formatHourLabel12h(data.managerReviewTime ?? "22:30")}
                  </>
                ) : (
                  <>
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        startingFleetSync || fleetSync?.status === "running"
                          ? "animate-spin"
                          : ""
                      }`}
                    />
                    {fleetSync?.status === "running"
                      ? `Syncing ${fleetSync.completedPages}/${fleetSync.totalPages || "..."}`
                      : startingFleetSync
                        ? "Starting..."
                        : fleetSync && fleetSync.cooldownRemainingSeconds > 0
                          ? `Sync Live (${fleetSync.cooldownRemainingSeconds}s)`
                          : "Sync Live"}
                  </>
                )}
              </button>
            )}
          </div>
        }
      />

      {/* Live On-Demand Sync Progress / Result Banner */}
      {fleetSync?.status === "running" && (
        <div
          role="status"
          aria-live="polite"
          className="glow-border glow-2 rounded-xl border border-primary-border bg-primary-soft px-4 py-3 text-fg"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary-light opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
              </span>
              <div className="text-xs text-fg">
                <span className="font-semibold text-fg">
                  Fetching live Instagram updates
                </span>{" "}
                <span className="tabular-nums text-fg-muted">
                  &middot; {fleetSync.completedPages} / {fleetSync.totalPages}{" "}
                  {fleetSync.totalPages === 1 ? "page" : "pages"} &middot;{" "}
                  {Math.max(1, Math.round(fleetSync.elapsedMs / 1000))}s elapsed
                </span>
                {fleetSync.activeCities.length > 0 && (
                  <span className="ml-1.5 hidden text-fg-muted sm:inline">
                    &middot; Active:{" "}
                    {fleetSync.activeCities.slice(0, 4).join(", ")}
                    {fleetSync.activeCities.length > 4
                      ? ` +${fleetSync.activeCities.length - 4}`
                      : ""}
                  </span>
                )}
              </div>
            </div>
            <span className="text-xs font-bold tabular-nums text-primary-light">
              {fleetSync.percent}%
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${Math.max(6, fleetSync.percent)}%` }}
            />
          </div>
        </div>
      )}

      {syncCooldownNotice && fleetSync?.status !== "running" && (
        <div className="glow-border glow-warning flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-border bg-warning-soft px-3.5 py-2.5 text-xs text-warning">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 shrink-0 text-warning" />
            <span>{syncCooldownNotice}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleStartLiveSync(true)}
              className="btn-secondary-dark rounded-md px-2.5 py-1 text-[11px] font-semibold"
            >
              Force Sync Now
            </button>
            <button
              type="button"
              onClick={() => setSyncCooldownNotice(null)}
              aria-label="Dismiss notice"
              className="text-fg-muted transition-colors duration-150 hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {fleetSync &&
        (fleetSync.status === "completed" || fleetSync.status === "failed") &&
        fleetSync.jobId &&
        syncBannerDismissedJobId !== fleetSync.jobId && (
          <div
            role="status"
            className={`glow-border flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              fleetSync.failed > 0
                ? "glow-warning border-warning-border bg-warning-soft text-warning"
                : "glow-success border-success-border bg-success-soft text-success"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {fleetSync.failed > 0 ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-warning" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
              )}
              <span className="font-semibold">
                {fleetSync.totalPages === 0
                  ? "No active connected Instagram pages to sync."
                  : `Live sync complete in ${((fleetSync.durationMs ?? 0) / 1000).toFixed(1)}s`}
              </span>
              {fleetSync.totalPages > 0 && (
                <span className="tabular-nums opacity-90">
                  &middot; {fleetSync.succeeded}/{fleetSync.totalPages} pages
                  synced
                  {fleetSync.storiesNewTotal > 0
                    ? ` · +${fleetSync.storiesNewTotal} new stories`
                    : ""}
                  {fleetSync.reelsSnapshottedTotal > 0
                    ? ` · ${fleetSync.reelsSnapshottedTotal} reel views refreshed`
                    : ""}
                  {fleetSync.failed > 0 ? ` · ${fleetSync.failed} failed` : ""}
                </span>
              )}
              {fleetSync.failures.length > 0 && (
                <span className="text-[11px] text-danger">
                  ({fleetSync.failures[0].cityName}: {fleetSync.failures[0].error})
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSyncBannerDismissedJobId(fleetSync.jobId)}
              aria-label="Dismiss sync summary"
              className="rounded p-0.5 text-fg-muted transition-colors duration-150 hover:text-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Subtle freshness indicator when idle */}
      {fleetSync?.status !== "running" && fleetSync?.lastSyncedAt && (
        <div className="flex items-center justify-between text-[11px] text-fg-muted px-0.5">
          <span>
            Last live sync:{" "}
            <strong className="font-medium text-fg">
              {formatRelativeTime(fleetSync.lastSyncedAt)}
            </strong>{" "}
            &middot; Automatic safety sync runs twice daily (12:01 PM &amp; 10:01 PM IST)
          </span>
        </div>
      )}

      {/* 2. Compact 5-Card Scoped Daily Summary Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <MetricCard
          label="Met Deadline"
          value={`${scopedStats.complete}/${scopedStats.total}`}
          badge={`${metPct}%`}
          subtext={
            scopedStats.incomplete > 0
              ? `${scopedStats.incomplete} sync incomplete (excl.)`
              : "Both daily tasks done"
          }
          tone="success"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Missed / Short"
          value={scopedStats.missed + scopedStats.partial}
          subtext={`${scopedStats.partial} partial · ${scopedStats.missed} missed`}
          tone={
            scopedStats.missed > 0
              ? "danger"
              : scopedStats.partial > 0
                ? "warning"
                : "success"
          }
          icon={<AlertCircle className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Story Tasks"
          value={`${scopedStats.storiesPosted}/${scopedStats.storiesTarget}`}
          badge={`${storiesPct}%`}
          subtext={`${filteredRows.filter((r) => r.stories_done).length}/${scopedStats.total} pages hit story min`}
          tone="accent"
          icon={<Images className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Reel Tasks"
          value={`${scopedStats.reelsPosted}/${scopedStats.reelsTarget}`}
          badge={`${reelsPct}%`}
          subtext={`${filteredRows.filter((r) => r.reels_done).length}/${scopedStats.total} pages hit reel min`}
          tone="accent"
          icon={<Film className="h-3.5 w-3.5" />}
        />
        <MetricCard
          label="Monthly Views"
          value={formatCompact(scopedStats.cycleViews)}
          badge={data.cycle.label}
          subtext={
            scopedStats.cycleViews !== null
              ? `${formatNumber(scopedStats.totalCycleReels)} reels · ${formatCompact(scopedStats.avgPerReel)}/reel`
              : "No insight view data yet"
          }
          tone="accent"
          icon={<TrendingUp className="h-3.5 w-3.5" />}
        />
      </div>

      {/* 3. Clean Single-Row Filter & Search Toolbar */}
      {(() => {
        const isAdvancedStatus =
          statusTab === "behind" ||
          statusTab === "stories_short" ||
          statusTab === "reels_short" ||
          statusTab === "incomplete";
        const extraFilterCount =
          selectedPageIds.length +
          (ownerFilter ? 1 : 0) +
          (isAdvancedStatus ? 1 : 0);

        return (
          <div className="card-panel px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* Search */}
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search page, @handle, or owner..."
                  className="input-dark w-full rounded-lg py-1.5 pl-8 pr-7 text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle transition-colors hover:text-fg"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Compact 4-State Segmented Status Control */}
              <div className="seg-group inline-flex items-center text-[11.5px]">
                {(
                  [
                    { id: "all" as const, label: "All", count: data.counts.total },
                    { id: "complete" as const, label: "Met", count: data.counts.complete },
                    { id: "partial" as const, label: "Partial", count: data.counts.partial },
                    { id: "missed" as const, label: "Missed", count: data.counts.missed },
                  ]
                ).map((tab) => {
                  const active = statusTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStatusTab(tab.id)}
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

              {/* Unified Filter Popover (Pages, Owner, Task Gaps) */}
              <div className="relative" ref={pickerRef}>
                <button
                  type="button"
                  onClick={() => setPagePickerOpen((o) => !o)}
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

                {pagePickerOpen && (
                  <div className="popover-surface absolute right-0 z-30 mt-1.5 w-72 rounded-xl p-3 space-y-3">
                    {/* Task Gap Quick Filters */}
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                        Task Breakdown
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            {
                              id: "behind" as const,
                              label: `Action Needed (${data.counts.partial + data.counts.missed})`,
                            },
                            {
                              id: "stories_short" as const,
                              label: `Stories Short (${data.counts.total - data.counts.storiesDone})`,
                            },
                            {
                              id: "reels_short" as const,
                              label: `Reels Short (${data.counts.total - data.counts.reelsDone})`,
                            },
                            {
                              id: "incomplete" as const,
                              label: `Incomplete (${data.counts.incomplete})`,
                            },
                          ]
                        ).map((opt) => {
                          const active = statusTab === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                setStatusTab(active ? "all" : opt.id)
                              }
                              className={`rounded-md px-2 py-1.5 text-left text-[11px] font-medium transition-colors ${
                                active ? "chip-filter-active" : "chip-filter"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Owner / Handler Select */}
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
                          {owners.map((owner) => (
                            <option key={owner} value={owner}>
                              {owner}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Specific Pages Checklist */}
                    <div className="space-y-1.5 border-t border-border pt-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                          Pages ({data.rows.length})
                        </span>
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedPageIds(
                                pickerCandidates.map((r) => r.page_id)
                              )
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
                      {data.rows.length > 5 && (
                        <input
                          type="text"
                          value={pagePickerSearch}
                          onChange={(e) => setPagePickerSearch(e.target.value)}
                          placeholder="Find page..."
                          className="input-dark w-full rounded-md px-2.5 py-1 text-xs"
                        />
                      )}
                      <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5">
                        {pickerCandidates.map((r) => {
                          const checked = selectedPageIds.includes(r.page_id);
                          return (
                            <label
                              key={r.page_id}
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
                                  onChange={() => togglePageSelection(r.page_id)}
                                  className="h-3.5 w-3.5 rounded border-border-strong accent-primary"
                                />
                                <span className="truncate font-medium">
                                  {r.city_name}
                                </span>
                              </span>
                              <span className="text-[10.5px] text-fg-subtle truncate max-w-[90px]">
                                {r.username ? `@${r.username}` : ""}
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
                            clearAllFilters();
                            setPagePickerOpen(false);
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

              {hasFilters && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-primary-light transition-colors duration-150 hover:bg-primary-soft hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" /> Reset
                </button>
              )}
            </div>

            {/* Active sub-filter chips strip (only visible when secondary filters are applied) */}
            {(selectedPageIds.length > 0 || ownerFilter || isAdvancedStatus) && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
                {isAdvancedStatus && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light">
                    {statusTab === "behind"
                      ? "Action Needed"
                      : statusTab === "stories_short"
                        ? "Stories Short"
                        : statusTab === "reels_short"
                          ? "Reels Short"
                          : "Sync Incomplete"}
                    <button
                      type="button"
                      onClick={() => setStatusTab("all")}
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
                  const row = data.rows.find((r) => r.page_id === pid);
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

      {/* 4. Perfectly Defined Daily Compliance Matrix */}
      <div className="card-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-4 py-2.5">
          <div className="text-xs font-semibold text-fg">
            Daily Compliance Grid &mdash;{" "}
            <span className="font-normal text-fg-muted">
              Showing {paginatedRows.length} of {filteredRows.length} page
              {filteredRows.length === 1 ? "" : "s"} for {data.dateKey}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-fg-muted">
            <span>Rows per page:</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="input-dark rounded px-1.5 py-0.5 text-[11px] font-medium"
            >
              <option value={15}>15</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
        </div>

        {paginatedRows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Filter className="h-4 w-4" />}
              title="No pages match your current filter"
              description="Clear one or more filters above to view all tracked Instagram pages."
              action={
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="rounded-lg border border-primary bg-primary-strong px-3 py-1.5 text-xs font-semibold text-on-accent transition-colors duration-150 hover:bg-primary"
                >
                  Reset Filters
                </button>
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile-First Manager Cards (< 768px — zero horizontal scroll for 10:30 PM phone checks) */}
            <div className="divide-y divide-border md:hidden">
              {paginatedRows.map((row) => {
                const work = computeDailyWork(row);
                const monthlyVal =
                  viewsMetricMode === "cycle"
                    ? row.cycle_reel_views
                    : row.cycle_views_gained;
                const pctCls =
                  work.pct === null
                    ? "text-incomplete"
                    : work.pct === 100
                      ? "text-success"
                      : work.pct === 0
                        ? "text-danger"
                        : "text-warning";

                return (
                  <div
                    key={row.page_id}
                    className={`border-l-[3px] bg-surface p-3.5 space-y-3 ${ROW_EDGE_COLOR[row.status]}`}
                  >
                    {/* Top row: Page identity + Verdict & Work % */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Link
                            href={`/pages/${row.page_id}`}
                            className="truncate font-display text-sm font-semibold text-fg hover:text-primary-light"
                          >
                            {row.city_name}
                          </Link>
                          {row.locked_at && (
                            <Lock className="h-3 w-3 shrink-0 text-fg-subtle" />
                          )}
                        </div>
                        <div className="truncate text-[11px] text-fg-muted">
                          {row.username ? `@${row.username}` : "Unconnected"}
                          {row.owner_label ? ` · ${row.owner_label}` : ""}
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <div
                          className={`font-display text-sm font-bold tabular-nums leading-none ${pctCls}`}
                        >
                          {work.pct !== null ? `${work.pct}%` : "—"}
                        </div>
                        <div className="mt-1">
                          {row.status === "complete" && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-success-border bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                              Met Deadline
                            </span>
                          )}
                          {row.status === "partial" && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                              {data.isToday ? "Behind" : "Short"}
                            </span>
                          )}
                          {row.status === "missed" && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                              {data.isToday ? "Nothing" : "Missed"}
                            </span>
                          )}
                          {row.status === "incomplete" && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-incomplete-border bg-incomplete-soft px-1.5 py-0.5 text-[10px] font-semibold text-incomplete">
                              Incomplete
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Stories + Reels 2-column progress strip */}
                    <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border bg-surface-2 p-2.5">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-fg-muted">
                            Stories
                          </span>
                          <span className="font-semibold tabular-nums text-fg">
                            {row.stories_count}/{row.story_min}
                          </span>
                        </div>
                        <ProgressBar
                          current={row.stories_count}
                          target={row.story_min}
                          showFraction={false}
                          tone={
                            row.status === "incomplete" ? "neutral" : "accent"
                          }
                        />
                      </div>

                      <div className="flex flex-col justify-between">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-fg-muted">
                            Reels
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              row.status === "incomplete"
                                ? "text-incomplete"
                                : row.reels_done
                                  ? "text-success"
                                  : "text-danger"
                            }`}
                          >
                            {row.reels_count}/{row.reel_min} Reels
                          </span>
                        </div>
                        {(row.posts_count ?? 0) > 0 ? (
                          <span className="mt-1 inline-flex w-fit items-center rounded border border-info-border bg-info-soft px-1.5 py-0.5 text-[9.5px] font-semibold text-info">
                            +
                            {formatPostsCarouselsSummary(
                              row.carousels_count ?? 0,
                              row.single_posts_count ?? 0
                            )}
                          </span>
                        ) : (
                          <span className="mt-1 text-[10px] text-fg-subtle">
                            {row.stories_short > 0 || row.reels_short > 0
                              ? [
                                  row.stories_short > 0
                                    ? `-${row.stories_short} Stories`
                                    : null,
                                  row.reels_short > 0
                                    ? `-${row.reels_short} ${row.reels_short === 1 ? "Reel" : "Reels"}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : "All daily minimums met"}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Live clickable content links */}
                    <div>
                      <ReelLinkPills
                        reels={[...(row.reels ?? []), ...(row.posts ?? [])]}
                        variant="column"
                        timezone={data.timezone}
                        emptyLabel="— No Reels or Posts yet"
                      />
                    </div>

                    {/* Card footer: Monthly Views + Quick Actions */}
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                      <div className="text-[11px] tabular-nums text-fg-muted">
                        Monthly Views:{" "}
                        <strong className="font-semibold text-fg">
                          {formatCompact(monthlyVal)}
                        </strong>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDayDetail(row)}
                          className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <Eye className="h-3 w-3" />
                          Log
                        </button>
                        {data.isAdmin && data.isToday && (
                          <button
                            type="button"
                            disabled={syncingId === row.page_id}
                            onClick={() => handleSyncNow(row)}
                            className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${syncingId === row.page_id ? "animate-spin" : ""}`}
                            />
                            Sync
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Compliance Grid Table (>= 768px) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[960px] table-fixed border-collapse text-left text-xs">
              <colgroup>
                <col className="w-[17.5%]" />
                <col className="w-[11%]" />
                <col className="w-[8.5%]" />
                <col className="w-[19.5%]" />
                <col className="w-[13%]" />
                <col className="w-[11.5%]" />
                <col className="w-[10.5%]" />
                <col className="w-[8.5%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-surface-2">
                <tr className="border-b border-border text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="border-r border-border px-3 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("city_name")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Instagram Page
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("stories_count")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Stories
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("reels_count")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Reels
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1">
                      <Link2 className="h-3 w-3 text-primary" />
                      Content Links (Live)
                    </span>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Verdict
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("daily_work_pct")}
                      className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      Daily Work %
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="border-r border-border px-2.5 py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort("cycle_reel_views")}
                      className="inline-flex items-center justify-end gap-1 transition-colors duration-150 hover:text-fg"
                    >
                      {viewsMetricMode === "cycle"
                        ? "Mo. Views"
                        : "Gained"}
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-2 py-2.5 text-right whitespace-nowrap">
                    Log
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {paginatedRows.map((row) => {
                  const monthlyVal =
                    viewsMetricMode === "cycle"
                      ? row.cycle_reel_views
                      : row.cycle_views_gained;

                  return (
                    <tr
                      key={row.page_id}
                      className={`border-l-[3px] transition-colors duration-150 hover:bg-surface-3 ${ROW_EDGE_COLOR[row.status]}`}
                    >
                      {/* Col 1: Page identity */}
                      <td className="border-r border-border px-3 py-2.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Link
                            href={`/pages/${row.page_id}`}
                            className="truncate font-semibold text-fg transition-colors duration-150 hover:text-primary-light"
                          >
                            {row.city_name}
                          </Link>
                          {row.locked_at ? (
                            <span title="Locked permanent record" className="shrink-0">
                              <Lock className="h-3 w-3 text-fg-subtle" />
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate text-[10.5px] text-fg-muted">
                          {row.username ? `@${row.username}` : "Unconnected"}
                          {row.owner_label ? ` · ${row.owner_label}` : ""}
                        </div>
                      </td>

                      {/* Col 2: Story Task */}
                      <td className="border-r border-border px-2.5 py-2.5">
                        <div className="mb-1 flex items-center justify-between gap-1">
                          <span className="font-semibold tabular-nums text-fg">
                            {row.stories_count}/{row.story_min}
                          </span>
                          {row.status === "incomplete" ? (
                            <span className="text-[10px] font-medium text-incomplete">
                              Sync
                            </span>
                          ) : row.stories_done ? (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-success">
                              <Check className="h-2.5 w-2.5" /> Done
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold tabular-nums text-danger">
                              -{row.stories_short}
                            </span>
                          )}
                        </div>
                        <ProgressBar
                          current={row.stories_count}
                          target={row.story_min}
                          showFraction={false}
                          tone={row.status === "incomplete" ? "neutral" : "accent"}
                        />
                      </td>

                      {/* Col 3: Reel Task + Optional Carousels/Posts Badge */}
                      <td className="border-r border-border px-2.5 py-2.5 whitespace-nowrap">
                        {row.status === "incomplete" ? (
                          <span className="glow-chip-incomplete inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-incomplete-border bg-incomplete-soft px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-incomplete">
                            {row.reels_count}/{row.reel_min} · ?
                          </span>
                        ) : row.reels_done ? (
                          <span className="glow-chip-success inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-success-border bg-success-soft px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-success">
                            <Check className="h-3 w-3 shrink-0 text-success" />
                            {row.reels_count}/{row.reel_min} Reels
                          </span>
                        ) : (
                          <span className="glow-chip-danger inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-danger">
                            <XCircle className="h-3 w-3 shrink-0 text-danger" />
                            {row.reels_count}/{row.reel_min} Reels
                          </span>
                        )}
                        {(row.posts_count ?? 0) > 0 && (
                          <div className="mt-1">
                            <span className="inline-flex items-center rounded-md border border-info-border bg-info-soft px-1.5 py-0.5 text-[9.5px] font-semibold tabular-nums text-info">
                              +{formatPostsCarouselsSummary(row.carousels_count ?? 0, row.single_posts_count ?? 0)}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Col 4: Saved Live Content Links (Reels, Carousels & Posts) */}
                      <td className="border-r border-border px-2.5 py-2">
                        <ReelLinkPills
                          reels={[...(row.reels ?? []), ...(row.posts ?? [])]}
                          variant="column"
                          timezone={data.timezone}
                          emptyLabel="— No Reels or Posts"
                        />
                      </td>

                      {/* Col 5: Clear Deadline Verdict */}
                      <td className="border-r border-border px-2.5 py-2.5">
                        {row.status === "complete" && (
                          <div>
                            <span className="glow-chip-success inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-success-border bg-success-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-success">
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
                              Met Deadline
                            </span>
                            <div className="mt-0.5 truncate text-[10px] text-success">
                              All tasks done
                            </div>
                          </div>
                        )}
                        {row.status === "partial" && (
                          <div>
                            <span className="glow-chip-warning inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-warning-border bg-warning-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-warning">
                              <Clock className="h-3 w-3 shrink-0 text-warning" />
                              {data.isToday ? "Behind" : "Short"}
                            </span>
                            <div className="mt-0.5 truncate text-[10px] font-medium text-warning tabular-nums">
                              {[
                                row.stories_short > 0
                                  ? `-${row.stories_short} Stories`
                                  : null,
                                row.reels_short > 0
                                  ? `-${row.reels_short} ${row.reels_short === 1 ? "Reel" : "Reels"}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>
                        )}
                        {row.status === "missed" && (
                          <div>
                            <span className="glow-chip-danger inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-danger">
                              <XCircle className="h-3 w-3 shrink-0 text-danger" />
                              {data.isToday ? "Nothing" : "Missed"}
                            </span>
                            <div className="mt-0.5 truncate text-[10px] font-medium text-danger tabular-nums">
                              -{row.story_min} Stories · -{row.reel_min} Reels
                            </div>
                          </div>
                        )}
                        {row.status === "incomplete" && (
                          <div>
                            <span className="glow-chip-incomplete inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-incomplete-border bg-incomplete-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-incomplete">
                              Incomplete
                            </span>
                            <div className="mt-0.5 truncate text-[10px] text-incomplete">
                              Excluded
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Col 6: Daily Work % & Numeric Breakdown (no color boxes) */}
                      <td className="border-r border-border px-2.5 py-2.5">
                        {(() => {
                          const work = computeDailyWork(row);
                          const pctCls =
                            work.pct === null
                              ? "text-incomplete"
                              : work.pct === 100
                                ? "text-success"
                                : work.pct === 0
                                  ? "text-danger"
                                  : "text-warning";
                          return (
                            <div>
                              <div className="flex items-baseline justify-between gap-1">
                                <span
                                  className={`font-display text-[12.5px] font-bold tabular-nums ${pctCls}`}
                                >
                                  {work.pct !== null ? `${work.pct}%` : "—"}
                                </span>
                                <span className="text-[10.5px] font-medium tabular-nums text-fg-muted">
                                  {work.done}/{work.total}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[10px] tabular-nums text-fg-subtle">
                                7d {work.last7Done}/{work.last7Countable} ·{" "}
                                {formatPct(row.cycle_completion_pct)}
                              </div>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Col 7: Monthly Views (dedicated views column!) */}
                      <td className="border-r border-border px-2.5 py-2.5 text-right">
                        <div className="font-bold tabular-nums text-fg">
                          {formatCompact(monthlyVal)}
                        </div>
                        {row.monthly_views_target ? (
                          <div className="mt-0.5 truncate text-[10px] font-medium tabular-nums text-primary-light">
                            {formatPct(row.target_progress_pct)} goal
                          </div>
                        ) : (
                          <div className="mt-0.5 truncate text-[10px] tabular-nums text-fg-subtle">
                            {row.cycle_reels_count} reels
                          </div>
                        )}
                      </td>

                      {/* Col 8: Inspect & Quick Actions */}
                      <td className="px-2 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openDayDetail(row)}
                            title="Inspect full story & reel timeline"
                            className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-semibold"
                          >
                            <Eye className="h-3 w-3" />
                            Log
                          </button>
                          {data.isAdmin && data.isToday && (
                            <button
                              type="button"
                              disabled={syncingId === row.page_id}
                              onClick={() => handleSyncNow(row)}
                              title="Sync this page now"
                              className="btn-secondary-dark rounded-md p-1"
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${syncingId === row.page_id ? "animate-spin" : ""}`}
                              />
                            </button>
                          )}
                          {data.isAdmin && !data.isToday && (
                            <button
                              type="button"
                              disabled={backfillingId === row.page_id}
                              onClick={() => handleBackfill(row)}
                              title="Admin Backfill this day"
                              className="btn-secondary-dark rounded-md p-1"
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        {/* Pagination footer for 50+ page fleets */}
        {filteredRows.length > pageSize && (
          <div className="flex items-center justify-between border-t border-border bg-surface-2 px-4 py-2 text-xs text-fg-muted">
            <span>
              Page <strong className="text-fg">{currentPage}</strong> of{" "}
              <strong className="text-fg">{totalPagesCount}</strong> ({filteredRows.length} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => p - 1)}
                className="btn-secondary-dark rounded-md px-2.5 py-1 text-xs font-medium"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={currentPage >= totalPagesCount}
                onClick={() => setCurrentPage((p) => p + 1)}
                className="btn-secondary-dark rounded-md px-2.5 py-1 text-xs font-medium"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 5. Day Activity Instant Log Slide-Over Drawer (Every Story & Reel Timestamp) */}
      <ModalDrawer
        open={Boolean(drawerRow)}
        onClose={() => setDrawerRow(null)}
        title={drawerRow ? `${drawerRow.city_name} — ${drawerRow.date}` : ""}
        subtitle={
          drawerRow
            ? `${drawerRow.stories_count}/${drawerRow.story_min} Stories · ${drawerRow.reels_count}/${drawerRow.reel_min} Reels${(drawerRow.posts_count ?? 0) > 0 ? ` · ${formatPostsCarouselsSummary(drawerRow.carousels_count ?? 0, drawerRow.single_posts_count ?? 0)}` : ""} · Monthly views: ${formatCompact(drawerRow.cycle_reel_views)}`
            : undefined
        }
      >
        {!drawerItems ? (
          <div className="py-10 text-center text-xs text-fg-muted">
            Loading captured story &amp; reel timeline...
          </div>
        ) : (
          <div className="space-y-5">
            {/* Quick verdict banner */}
            {drawerRow && (
              <div
                className={`glow-border flex items-center justify-between rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs ${
                  drawerRow.status === "complete"
                    ? "glow-success"
                    : drawerRow.status === "partial"
                      ? "glow-warning"
                      : drawerRow.status === "missed"
                        ? "glow-danger"
                        : "glow-incomplete"
                }`}
              >
                <div>
                  <span className="font-semibold text-fg">
                    {drawerRow.status === "complete"
                      ? "Deadline Met"
                      : drawerRow.status === "partial"
                        ? "Partial — Short of Target"
                        : drawerRow.status === "missed"
                          ? "Missed Daily Minimum"
                          : "Sync Incomplete (Excluded)"}
                  </span>
                  <div className="text-[11px] text-fg-muted">
                    Owner: {drawerRow.owner_label || "Unassigned"} &middot;{" "}
                    {drawerRow.username ? `@${drawerRow.username}` : "Unconnected"}
                  </div>
                </div>
                <Link
                  href={`/pages/${drawerRow.page_id}`}
                  className="rounded-md border border-primary bg-primary-strong px-2.5 py-1 text-[11px] font-semibold text-on-accent transition-colors duration-150 hover:bg-primary"
                >
                  Full Page &rarr;
                </Link>
              </div>
            )}

            {/* Reels published that day */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Reels Posted ({drawerItems.reels.length})
              </h3>
              {drawerItems.reels.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-4 text-center text-xs text-fg-muted">
                  No reels published on {drawerRow?.date}.
                </div>
              ) : (
                <div className="space-y-2">
                  {drawerItems.reels.map((r, idx) => (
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
                            {formatDateTimeShort(r.posted_at, data.timezone)}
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

            {/* Carousels & Posts published that day */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Carousels &amp; Posts Published ({drawerItems.posts.length})
              </h3>
              {drawerItems.posts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-4 text-center text-xs text-fg-muted">
                  No Carousels or Photo Posts published on {drawerRow?.date}.
                </div>
              ) : (
                <div className="space-y-2">
                  {drawerItems.posts.map((post, idx) => {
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
                              {formatDateTimeShort(post.posted_at, data.timezone)}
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

            {/* Every captured story instant chronologically */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-fg-subtle">
                Story Timeline ({drawerItems.stories.length} archived)
              </h3>
              {drawerItems.stories.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-strong p-4 text-center text-xs text-fg-muted">
                  No stories captured on {drawerRow?.date}.
                </div>
              ) : (
                <div className="glow-border glow-1 divide-y divide-border rounded-lg border border-border bg-surface">
                  {drawerItems.stories.map((s, idx) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-primary-border bg-primary-soft text-[10px] font-bold tabular-nums text-primary-light">
                          {idx + 1}
                        </span>
                        <span className="truncate font-mono text-[11px] text-fg">
                          {s.id}
                        </span>
                      </div>
                      <span className="shrink-0 tabular-nums text-[11px] font-medium text-fg-muted">
                        {formatDateTimeShort(s.posted_at, data.timezone)}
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
