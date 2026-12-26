"use client";

import {
  ArrowUpDown,
  BarChart3,
  Calendar,
  CalendarRange,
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
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import {
  ReelLinkPills,
  type DayReelLinkItem,
} from "@/components/ui/ReelLinkPills";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import { DailyStatusChip } from "@/components/ui/StatusChip";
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
  reels?: DayReelLinkItem[];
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
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [below80, setBelow80] = useState<boolean>(false);
  const [missedOnly, setMissedOnly] = useState<boolean>(false);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [pagePickerSearch, setPagePickerSearch] = useState("");
  const [dateRangeOpen, setDateRangeOpen] = useState(false);
  const [data, setData] = useState<HistoryApiResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const pickerRef = useRef<HTMLDivElement>(null);
  const dateRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPagePickerOpen(false);
      }
      if (dateRef.current && !dateRef.current.contains(e.target as Node)) {
        setDateRangeOpen(false);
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
    setStartDate("");
    setEndDate("");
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
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
      });
      if (selectedPageIds.length > 0) qs.set("pageIds", selectedPageIds.join(","));
      if (statusFilter) qs.set("status", statusFilter);
      if (startDate) qs.set("startDate", startDate);
      if (endDate) qs.set("endDate", endDate);
      if (below80) qs.set("below80", "true");
      if (missedOnly) qs.set("missedOnly", "true");

      const res = await fetch(`/api/history?${qs.toString()}`);
      setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [
    year,
    month,
    selectedPageIds,
    statusFilter,
    startDate,
    endDate,
    below80,
    missedOnly,
  ]);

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
    setStartDate("");
    setEndDate("");
    setBelow80(false);
    setMissedOnly(false);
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
    setDayDetail({ stories: d.stories || [], reels: d.reels || [] });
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

  const hasActiveFilters =
    selectedPageIds.length > 0 ||
    Boolean(statusFilter) ||
    Boolean(startDate) ||
    Boolean(endDate) ||
    below80 ||
    missedOnly;

  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  return (
    <div className="space-y-4">
      {/* Header & View Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-fg">
            History
          </h1>
          <p className="mt-0.5 text-xs text-fg-muted">
            Permanent locked day-by-day record &middot; Cycle{" "}
            <strong className="font-medium text-fg">
              {data.cycle.label}
            </strong>{" "}
            ({data.cycle.startDateKey} to {data.cycle.endDateKey})
          </p>
        </div>

        <div className="seg-group inline-flex text-xs">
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
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors duration-150 ${
                  view === t.id ? "seg-item-active" : "seg-item"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Clean Unified Filter Toolbar */}
      <div className="card-panel px-3.5 py-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. Unified Month/Year Stepper Pill */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-surface-2 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="btn-secondary-dark rounded-md p-1"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <select
              value={month}
              aria-label="Month"
              onChange={(e) => {
                setMonth(Number(e.target.value));
                setStartDate("");
                setEndDate("");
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
              aria-label="Year"
              onChange={(e) => {
                setYear(Number(e.target.value));
                setStartDate("");
                setEndDate("");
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
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="btn-secondary-dark rounded-md p-1"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="hidden sm:inline-block h-4 w-px bg-border" />

          {/* 2. Searchable Multi-Page Picker (scales cleanly to 50+ pages) */}
          <div className="relative" ref={pickerRef}>
            <button
              type="button"
              onClick={() => setPagePickerOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                selectedPageIds.length > 0
                  ? "chip-filter-active"
                  : "chip-filter"
              }`}
            >
              <Filter className="h-3.5 w-3.5 opacity-75" />
              {selectedPageIds.length > 0
                ? `Pages (${selectedPageIds.length})`
                : `All Pages (${data.pages.length})`}
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </button>

            {pagePickerOpen && (
              <div className="popover-surface absolute left-0 z-30 mt-1.5 w-64 rounded-lg">
                <div className="border-b border-border p-2">
                  <input
                    type="text"
                    value={pagePickerSearch}
                    onChange={(e) => setPagePickerSearch(e.target.value)}
                    placeholder="Find city page..."
                    className="input-dark w-full rounded-md px-2.5 py-1 text-xs"
                  />
                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPageIds(
                          data.pages
                            .filter((p) =>
                              `${p.city_name} ${p.username ?? ""}`
                                .toLowerCase()
                                .includes(pagePickerSearch.trim().toLowerCase())
                            )
                            .map((p) => p.id)
                        )
                      }
                      className="font-medium text-primary-light transition-colors duration-150 hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPageIds([])}
                      className="btn-secondary-dark rounded px-1.5 py-0.5 text-[11px]"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto p-1.5 space-y-0.5">
                  {data.pages
                    .filter((p) =>
                      `${p.city_name} ${p.username ?? ""}`
                        .toLowerCase()
                        .includes(pagePickerSearch.trim().toLowerCase())
                    )
                    .map((p) => {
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
                              className="h-3.5 w-3.5 rounded border-border-strong bg-surface accent-primary"
                            />
                            <span className="truncate font-medium">
                              {p.city_name}
                            </span>
                          </span>
                          <span className="truncate text-[10.5px] text-fg-subtle max-w-[90px]">
                            {p.username ? `@${p.username}` : ""}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          {/* 3. Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              statusFilter ? "ring-1 ring-primary" : ""
            }`}
          >
            <option value="">All Statuses</option>
            <option value="complete">Complete</option>
            <option value="partial">Partial</option>
            <option value="missed">Missed</option>
            <option value="incomplete">Incomplete</option>
          </select>

          {/* 4. Clean Toggle Pills (Below 80% & Missed Only) */}
          <button
            type="button"
            onClick={() => setBelow80((v) => !v)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
              below80 ? "chip-filter-active" : "chip-filter"
            }`}
          >
            Below 80%
          </button>

          <button
            type="button"
            onClick={() => setMissedOnly((v) => !v)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
              missedOnly ? "chip-filter-active" : "chip-filter"
            }`}
          >
            Missed Only
          </button>

          {/* 5. Collapsible Date Range Popover */}
          <div className="relative" ref={dateRef}>
            <button
              type="button"
              onClick={() => setDateRangeOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                startDate || endDate ? "chip-filter-active" : "chip-filter"
              }`}
            >
              <CalendarRange className="h-3.5 w-3.5 opacity-75" />
              {startDate || endDate
                ? `${startDate || "Start"} → ${endDate || "End"}`
                : "Date Range"}
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </button>

            {dateRangeOpen && (
              <div className="popover-surface absolute right-0 z-30 mt-1.5 w-72 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-fg">
                  <span>Custom Date Range</span>
                  {(startDate || endDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setStartDate("");
                        setEndDate("");
                      }}
                      className="btn-secondary-dark rounded px-1.5 py-0.5 text-[11px]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[10.5px] font-medium text-fg-muted">
                    <span>From</span>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="input-dark w-full rounded-md px-2 py-1 text-xs"
                    />
                  </label>
                  <label className="space-y-1 text-[10.5px] font-medium text-fg-muted">
                    <span>To</span>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="input-dark w-full rounded-md px-2 py-1 text-xs"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-secondary-dark ml-auto inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold"
            >
              <X className="h-3.5 w-3.5" /> Reset
            </button>
          )}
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
                    <th className="px-4 py-3">Reel Links (Live)</th>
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
                          reels={r.reels ?? []}
                          variant="column"
                          timezone={data.timezone}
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
