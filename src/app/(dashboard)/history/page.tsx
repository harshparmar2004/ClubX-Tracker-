"use client";

import {
  ArrowUpDown,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileBarChart2,
  Filter,
  Table2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import {
  ReelLinkPills,
  type DayReelLinkItem,
} from "@/components/ui/ReelLinkPills";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip } from "@/components/ui/StatusChip";
import {
  fetchJsonCached,
  getCachedJson,
} from "@/lib/cache/client-cache";
import type { DailyRecord, DailyStatus, Story } from "@/lib/db/types";
import {
  formatCompact,
  formatDateTimeShort,
  formatNumber,
  formatPct,
} from "@/lib/format";
import type { PageCycleMetrics } from "@/lib/metrics/analytics";

interface TableRecordRow extends DailyRecord {
  city_name: string;
  username: string | null;
  owner_label: string;
  posts_count?: number;
  carousels_count?: number;
  single_posts_count?: number;
  reels?: DayReelLinkItem[];
  posts?: DayReelLinkItem[];
}

interface HistoryApiResponse {
  cycle: {
    label: string;
    year: number;
    month: number;
    startDateKey: string;
    endDateKey: string;
    elapsedDays: number;
    totalDays: number;
  };
  todayKey: string;
  timezone: string;
  monthStartDay: number;
  pages: Array<{
    id: string;
    city_name: string;
    username: string | null;
    owner_label: string;
  }>;
  calendarDates: string[];
  summaryRows: PageCycleMetrics[];
  tableRows: TableRecordRow[];
}

type ViewTab = "calendar" | "table" | "summary";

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

const STATUS_FILTER_OPTIONS = [
  { value: "", label: "All Statuses", dot: "bg-fg-subtle" },
  { value: "complete", label: "Complete", dot: "bg-success" },
  { value: "partial", label: "Partial", dot: "bg-warning" },
  { value: "missed", label: "Missed", dot: "bg-danger" },
  { value: "incomplete", label: "Incomplete", dot: "bg-incomplete" },
] as const;

const CELL_COLORS: Record<DailyStatus, string> = {
  complete:
    "border border-success-border bg-success-soft text-success hover:brightness-125 hover:border-border-strong",
  partial:
    "border border-warning-border bg-warning-soft text-warning hover:brightness-125 hover:border-border-strong",
  missed:
    "border border-danger-border bg-danger-soft text-danger hover:brightness-125 hover:border-border-strong",
  incomplete:
    "border border-incomplete-border bg-incomplete-soft text-incomplete hover:brightness-125 hover:border-border-strong",
};

const CELL_GLOWS: Record<DailyStatus, string> = {
  complete: "glow-border glow-success glow-hover",
  partial: "glow-border glow-warning glow-hover",
  missed: "glow-border glow-danger glow-hover",
  incomplete: "glow-border glow-incomplete glow-hover",
};

export default function HistoryPage() {
  const now = new Date();
  const [view, setView] = useState<ViewTab>("calendar");
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [statusPickerOpen, setStatusPickerOpen] = useState(false);
  const initialHist = getCachedJson<HistoryApiResponse>(
    `/api/history?year=${now.getFullYear()}&month=${now.getMonth() + 1}`
  );
  const [data, setData] = useState<HistoryApiResponse | null>(initialHist);
  const [loading, setLoading] = useState(!initialHist);

  const pickerRef = useRef<HTMLDivElement>(null);
  const statusPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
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
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const shiftMonth = (delta: number) => {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setMonth(nextMonth);
    setYear(nextYear);
  };

  // Sorting states
  const [tableSort, setTableSort] = useState<{
    key: keyof TableRecordRow;
    dir: "asc" | "desc";
  }>({ key: "date", dir: "desc" });

  const [summarySort, setSummarySort] = useState<{
    key: keyof PageCycleMetrics;
    dir: "asc" | "desc";
  }>({ key: "completionPct", dir: "desc" });

  // Day-click drawer (stories + reels)
  const [selectedDay, setSelectedDay] = useState<{
    pageId: string;
    cityName: string;
    date: string;
    record?: DailyRecord;
  } | null>(null);
  const [dayDetail, setDayDetail] = useState<{
    stories: Story[];
    reels: Array<{
      id: string;
      posted_at: string;
      permalink: string | null;
      caption: string | null;
      views: number | null;
      reach: number | null;
      likes: number | null;
    }>;
    posts: Array<{
      id: string;
      posted_at: string;
      permalink: string | null;
      caption: string | null;
      content_kind?: "reel" | "carousel" | "post";
      views: number | null;
      reach: number | null;
      likes: number | null;
    }>;
  } | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams({
      year: String(year),
      month: String(month),
    });
    if (selectedPageIds.length > 0) qs.set("pageIds", selectedPageIds.join(","));
    if (statusFilter) qs.set("status", statusFilter);
    const url = `/api/history?${qs.toString()}`;
    const cached = getCachedJson<HistoryApiResponse>(url);
    if (cached) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const json = await fetchJsonCached<HistoryApiResponse>(url, {
        staleMs: 30_000,
      });
      setData(json);
    } catch (err) {
      if (err instanceof Error && err.message.includes("401")) {
        window.location.href = "/login";
      }
    } finally {
      setLoading(false);
    }
  }, [year, month, selectedPageIds, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const togglePageSelection = (pageId: string) => {
    setSelectedPageIds((prev) =>
      prev.includes(pageId)
        ? prev.filter((id) => id !== pageId)
        : [...prev, pageId]
    );
  };

  const resetFilters = () => {
    setSelectedPageIds([]);
    setStatusFilter("");
    setPagePickerOpen(false);
    setStatusPickerOpen(false);
  };

  const openDayDrawer = async (
    pageId: string,
    cityName: string,
    date: string,
    record?: DailyRecord
  ) => {
    setSelectedDay({ pageId, cityName, date, record });
    setDayDetail(null);
    const res = await fetch(
      `/api/daily-tracker?date=${encodeURIComponent(date)}&detailPageId=${encodeURIComponent(pageId)}`
    );
    const d = await res.json();
    setDayDetail({
      stories: d.stories || [],
      reels: d.reels || [],
      posts: d.posts || [],
    });
  };

  // Lookup map (pageId:date) -> DailyRecord for Calendar view
  const recordLookup = useMemo(() => {
    const map = new Map<string, TableRecordRow>();
    for (const r of data?.tableRows ?? []) {
      map.set(`${r.page_id}:${r.date}`, r);
    }
    return map;
  }, [data]);

  const sortedTableRows = useMemo(() => {
    const rows = [...(data?.tableRows ?? [])];
    const mul = tableSort.dir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const va = a[tableSort.key];
      const vb = b[tableSort.key];
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === "number" && typeof vb === "number") {
        return (va - vb) * mul;
      }
      return String(va).localeCompare(String(vb)) * mul;
    });
    return rows;
  }, [data, tableSort]);

  const sortedSummaryRows = useMemo(() => {
    const rows = [...(data?.summaryRows ?? [])];
    const mul = summarySort.dir === "desc" ? -1 : 1;
    rows.sort((a, b) => {
      const va = a[summarySort.key];
      const vb = b[summarySort.key];
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === "number" && typeof vb === "number") {
        return (va - vb) * mul;
      }
      return String(va).localeCompare(String(vb)) * mul;
    });
    return rows;
  }, [data, summarySort]);

  const toggleTableSort = (key: keyof TableRecordRow) => {
    setTableSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: "desc" }
    );
  };

  const toggleSummarySort = (key: keyof PageCycleMetrics) => {
    setSummarySort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: "desc" }
    );
  };

  if (loading && !data) return <PageSkeleton />;
  if (!data) return null;

  const hasActiveFilters = selectedPageIds.length > 0 || Boolean(statusFilter);

  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  return (
    <div className="space-y-4">
      {/* Header (unified 64px top navbar) */}
      <PageHeaderBar
        title="History"
        badges={
          <span className="glow-border glow-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-fg-muted">
            {data.cycle.label}
          </span>
        }
        subtitle={`Permanent locked day-by-day record · ${data.cycle.startDateKey} to ${data.cycle.endDateKey}`}
      />

      {/* Balanced 3-Zone Bar: Month/Year (Left) | View Tabs (Center) | Page & Status Filters (Right) */}
      <div className="card-panel z-20 space-y-2.5 px-3.5 py-2.5">
        <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[1fr_auto_1fr]">
          {/* LEFT: Sleek Month / Year Stepper */}
          <div className="flex items-center justify-start">
            <div className="inline-flex h-9 items-center rounded-lg border border-border-strong bg-surface-2 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="Previous month"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <div className="flex items-center gap-0.5 px-1">
                <select
                  value={month}
                  aria-label="Month"
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="cursor-pointer rounded-md bg-transparent px-2 py-1 text-xs font-semibold text-fg transition-colors hover:bg-surface-3 focus:outline-none"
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
                  className="cursor-pointer rounded-md bg-transparent px-2 py-1 text-xs font-semibold tabular-nums text-fg transition-colors hover:bg-surface-3 focus:outline-none"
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
                  { id: "calendar", label: "Monthly Calendar", icon: Calendar },
                  { id: "table", label: "Daily Table", icon: Table2 },
                  { id: "summary", label: "Monthly Summary", icon: BarChart3 },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setView(t.id)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-semibold transition-all duration-150 whitespace-nowrap ${
                      view === t.id ? "seg-item-active" : "seg-item"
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
                  selectedPageIds.length > 0
                    ? "chip-filter-active"
                    : "btn-secondary-dark text-fg"
                }`}
              >
                <Filter className="h-3.5 w-3.5 opacity-80" />
                <span>
                  {selectedPageIds.length > 0
                    ? `Pages (${selectedPageIds.length})`
                    : `All Pages (${data.pages.length})`}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 opacity-60 transition-transform duration-150 ${
                    pagePickerOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {pagePickerOpen && (
                <div
                  role="listbox"
                  aria-label="Filter pages"
                  className="popover-surface absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-xl"
                >
                  <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-fg-subtle">
                      All Pages ({data.pages.length})
                    </span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedPageIds(data.pages.map((p) => p.id))
                        }
                        className="font-semibold text-primary-light hover:underline"
                      >
                        Select all
                      </button>
                      {selectedPageIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedPageIds([])}
                          className="text-fg-muted hover:text-fg"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="max-h-72 flex flex-col gap-0.5 overflow-y-auto p-1.5">
                    {data.pages.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-fg-muted">
                        No pages available.
                      </div>
                    ) : (
                      data.pages.map((p) => {
                        const checked = selectedPageIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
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
                                onChange={() => togglePageSelection(p.id)}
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
                  STATUS_FILTER_OPTIONS.find((o) => o.value === statusFilter) ??
                  STATUS_FILTER_OPTIONS[0];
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
                      statusFilter
                        ? "chip-filter-active"
                        : "btn-secondary-dark text-fg"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        statusFilter ? "bg-current" : activeOpt.dot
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
                      const selected = statusFilter === opt.value;
                      return (
                        <button
                          key={opt.value || "all"}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => {
                            setStatusFilter(opt.value);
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

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="btn-secondary-dark inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold"
              >
                <X className="h-3.5 w-3.5" /> Reset
              </button>
            )}
          </div>
        </div>

        {/* Active selected-pages tag strip (only shown when specific pages are isolated) */}
        {selectedPageIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
            <span className="text-[11px] font-medium text-fg-subtle">
              Showing:
            </span>
            {selectedPageIds.map((pid) => {
              const p = data.pages.find((x) => x.id === pid);
              if (!p) return null;
              return (
                <span
                  key={pid}
                  className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary-light"
                >
                  {p.city_name}
                  <button
                    type="button"
                    onClick={() => togglePageSelection(pid)}
                    className="transition-colors duration-150 hover:text-fg"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* VIEW 1: MONTHLY CALENDAR PER PAGE */}
      {view === "calendar" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-fg-muted px-1">
            <div className="glow-border glow-1 inline-flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface-2 px-2.5 py-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-success" /> Complete
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-warning" /> Partial
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-danger" /> Missed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-incomplete" /> Incomplete (excl.)
              </span>
            </div>
            <span className="text-fg-subtle ml-auto">
              Click any colored day cell to inspect its stories &amp; reels
            </span>
          </div>

          {sortedSummaryRows.length === 0 ? (
            <EmptyState
              title="No pages match your filters"
              description="Adjust or reset filters to view monthly compliance calendars."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {sortedSummaryRows.map((row) => (
                <div key={row.pageId} className="card-surface p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/pages/${row.pageId}`}
                          className="text-[13px] font-semibold text-fg transition-colors duration-150 hover:text-primary-light"
                        >
                          {row.cityName}
                        </Link>
                        <span className="text-xs font-semibold tabular-nums text-primary-light">
                          {formatPct(row.completionPct)}
                        </span>
                      </div>
                      <p className="text-xs text-fg-muted">
                        {row.daysComplete} complete &middot; {row.daysPartial} partial &middot;{" "}
                        {row.daysMissed} missed
                        {row.daysIncomplete > 0
                          ? ` · ${row.daysIncomplete} incomplete`
                          : ""}
                      </p>
                    </div>
                    <Link
                      href={`/history/report/${row.pageId}?year=${year}&month=${month}`}
                      className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                    >
                      <FileBarChart2 className="h-3 w-3" />
                      Page Report
                    </Link>
                  </div>

                  {/* Day grid */}
                  <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-11 p-0.5">
                    {data.calendarDates.map((dk) => {
                      const rec = recordLookup.get(`${row.pageId}:${dk}`);
                      const dayNum = dk.slice(8);
                      const isSelected =
                        selectedDay?.pageId === row.pageId &&
                        selectedDay?.date === dk;
                      if (!rec) {
                        return (
                          <div
                            key={dk}
                            title={`${dk}: No locked record`}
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
                          onClick={() =>
                            openDayDrawer(row.pageId, row.cityName, dk, rec)
                          }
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

      {/* VIEW 2: TABLE VIEW (1 row per page per day, sortable on every column) */}
      {view === "table" && (
        <div className="card-surface overflow-hidden">
          {sortedTableRows.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="No daily records match these filters"
                description="Try expanding your date range or clearing status filters."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                    {(
                      [
                        { key: "date", label: "Date", align: "left" },
                        { key: "city_name", label: "City Page", align: "left" },
                        { key: "status", label: "Status", align: "left" },
                        { key: "stories_count", label: "Stories", align: "right" },
                        { key: "reels_count", label: "Reels", align: "right" },
                      ] as const
                    ).map((col) => (
                      <th
                        key={col.key}
                        className={`px-4 py-3 ${
                          col.align === "right" ? "text-right" : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleTableSort(col.key)}
                          className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                        >
                          {col.label}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                    ))}
                    <th className="px-4 py-3">Content Links (Live)</th>
                    <th className="px-4 py-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {sortedTableRows.slice(0, 250).map((r) => (
                    <tr
                      key={r.id}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      <td className="px-4 py-3 font-medium tabular-nums text-fg whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-fg">
                          {r.city_name}
                        </div>
                        <div className="text-[11px] text-fg-subtle">
                          {r.username ? `@${r.username}` : ""}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <DailyStatusChip status={r.status} />
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-fg-muted">
                        {r.stories_count}/{r.story_min}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-fg-muted">
                        {r.reels_count}/{r.reel_min}
                      </td>
                      <td className="px-4 py-3 max-w-[260px]">
                        <ReelLinkPills
                          reels={[...(r.reels ?? []), ...(r.posts ?? [])]}
                          variant="column"
                          timezone={data.timezone}
                          emptyLabel="— No Reels or Posts"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            openDayDrawer(r.page_id, r.city_name, r.date, r)
                          }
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
          )}
        </div>
      )}

      {/* VIEW 3: MONTHLY SUMMARY (1 row per page, sortable on every column) */}
      {view === "summary" && (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                  {(
                    [
                      { key: "cityName", label: "City Page", align: "left" },
                      { key: "daysComplete", label: "Complete", align: "right" },
                      { key: "daysPartial", label: "Partial", align: "right" },
                      { key: "daysMissed", label: "Missed", align: "right" },
                      { key: "daysIncomplete", label: "Incomplete", align: "right" },
                      { key: "completionPct", label: "Completion %", align: "right" },
                      { key: "totalStories", label: "Stories", align: "right" },
                      { key: "totalReels", label: "Reels", align: "right" },
                      { key: "cycleReelViews", label: "Cycle Views", align: "right" },
                      { key: "cycleViewsGained", label: "Gained Views", align: "right" },
                    ] as const
                  ).map((col) => (
                    <th
                      key={col.key}
                      className={`px-3.5 py-3 ${
                        col.align === "right" ? "text-right" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSummarySort(col.key)}
                        className="inline-flex items-center gap-1 transition-colors duration-150 hover:text-fg"
                      >
                        {col.label}
                        <ArrowUpDown className="h-3 w-3" />
                      </button>
                    </th>
                  ))}
                  <th className="px-4 py-3 text-right">Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {sortedSummaryRows.map((s) => (
                  <tr
                    key={s.pageId}
                    className="transition-colors duration-150 hover:bg-surface-3"
                  >
                    <td className="px-3.5 py-2.5">
                      <Link
                        href={`/pages/${s.pageId}`}
                        className="font-medium text-fg transition-colors duration-150 hover:text-primary-light"
                      >
                        {s.cityName}
                      </Link>
                      <div className="text-[11px] text-fg-subtle">
                        {s.ownerLabel}
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-success font-medium">
                      {s.daysComplete}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-warning">
                      {s.daysPartial}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-danger font-medium">
                      {s.daysMissed}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-incomplete">
                      {s.daysIncomplete}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-fg">
                      {formatPct(s.completionPct)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-fg-muted">
                      {formatNumber(s.totalStories)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-fg-muted">
                      {formatNumber(s.totalReels)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-fg">
                      {formatCompact(s.cycleReelViews)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums text-primary-light">
                      {formatCompact(s.cycleViewsGained)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        href={`/history/report/${s.pageId}?year=${year}&month=${month}`}
                        className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                      >
                        Report
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Day Stories & Reels Drawer */}
      <ModalDrawer
        open={Boolean(selectedDay)}
        onClose={() => setSelectedDay(null)}
        title={
          selectedDay
            ? `${selectedDay.cityName} — ${selectedDay.date}`
            : ""
        }
        subtitle={
          selectedDay?.record
            ? `${selectedDay.record.stories_count}/${selectedDay.record.story_min} stories · ${selectedDay.record.reels_count}/${selectedDay.record.reel_min} reels · ${selectedDay.record.status.toUpperCase()}`
            : undefined
        }
      >
        {!dayDetail ? (
          <div className="py-10 text-center text-[13px] text-fg-muted">
            Loading stories &amp; reels...
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Reels ({dayDetail.reels.length})
              </h3>
              {dayDetail.reels.length === 0 ? (
                <p className="text-xs text-fg-muted">No reels published on this date.</p>
              ) : (
                <div className="space-y-2.5">
                  {dayDetail.reels.map((r) => (
                    <div
                      key={r.id}
                      className="glow-border glow-1 rounded-lg border border-border bg-surface p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-fg">
                          {formatDateTimeShort(r.posted_at, data.timezone)}
                        </span>
                        {r.permalink && (
                          <a
                            href={r.permalink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-primary-light transition-colors duration-150 hover:underline"
                          >
                            Open <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                      <p className="text-fg-muted">{r.caption || "(No caption)"}</p>
                      <div className="flex gap-4 text-[11px] text-fg-subtle tabular-nums">
                        <span>Views: {formatNumber(r.views)}</span>
                        <span>Reach: {formatNumber(r.reach)}</span>
                        <span>Likes: {formatNumber(r.likes)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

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
                        className="glow-border glow-1 rounded-lg border border-border bg-surface p-3.5 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span className="rounded border border-info-border bg-info-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                              {label}
                            </span>
                            <span className="font-medium text-fg">
                              {formatDateTimeShort(p.posted_at, data.timezone)}
                            </span>
                          </div>
                          {p.permalink && (
                            <a
                              href={p.permalink}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-info transition-colors duration-150 hover:underline"
                            >
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <p className="text-fg-muted">
                          {p.caption || "(No caption)"}
                        </p>
                        <div className="flex gap-4 text-[11px] text-fg-subtle tabular-nums">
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

            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Stories Archived ({dayDetail.stories.length})
              </h3>
              {dayDetail.stories.length === 0 ? (
                <p className="text-xs text-fg-muted">No stories recorded on this date.</p>
              ) : (
                <div className="glow-border glow-1 divide-y divide-border rounded-lg border border-border bg-surface">
                  {dayDetail.stories.map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3.5 py-2.5 text-xs"
                    >
                      <span className="font-mono text-fg">{s.id}</span>
                      <span className="text-fg-muted">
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
