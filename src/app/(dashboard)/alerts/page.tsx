"use client";

import {
  AlertTriangle,
  ArrowUpDown,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Target,
  Wrench,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeaderBar } from "@/components/layout/PageTopBar";
import { MetricCard } from "@/components/ui/MetricCard";
import { EmptyState, PageSkeleton } from "@/components/ui/Skeleton";
import {
  fetchJsonCached,
  getCachedJson,
  invalidateClientCache,
} from "@/lib/cache/client-cache";
import type { AlertType } from "@/lib/db/types";
import { formatDateShort, formatRelativeTime } from "@/lib/format";

interface AlertRow {
  id: string;
  page_id: string;
  city_name: string;
  username: string | null;
  owner_label: string;
  type: AlertType;
  message: string;
  created_at: string;
  resolved_at: string | null;
}

interface PageOption {
  id: string;
  city_name: string;
  username: string | null;
  owner_label: string;
}

interface AlertsSummary {
  openTotal: number;
  resolvedTotal: number;
  allTotal: number;
  affectedPagesOpen: number;
  totalPages: number;
  byTypeOpen: Record<AlertType, number>;
}

type StatusTab = "open" | "resolved" | "all";
type TimeWindow = "all" | "24h" | "7d" | "30d";
type SortCol = "created_at" | "city_name" | "type" | "status";

const TYPE_META: Record<
  AlertType,
  {
    label: string;
    shortLabel: string;
    severity: "Critical" | "High" | "Warning";
    severityRank: number;
    badge: string;
    dot: string;
    icon: typeof Target;
  }
> = {
  token_failed: {
    label: "Token Failed",
    shortLabel: "Token Failed",
    severity: "Critical",
    severityRank: 1,
    badge: "border-danger-border bg-danger-soft text-danger glow-chip-danger",
    dot: "bg-danger",
    icon: KeyRound,
  },
  missed_day: {
    label: "Missed Daily Minimum",
    shortLabel: "Missed Target",
    severity: "High",
    severityRank: 2,
    badge: "border-danger-border bg-danger-soft text-danger glow-chip-danger",
    dot: "bg-danger",
    icon: Target,
  },
  token_expiring: {
    label: "Token Expiring",
    shortLabel: "Token Expiring",
    severity: "Warning",
    severityRank: 3,
    badge: "border-warning-border bg-warning-soft text-warning glow-chip-warning",
    dot: "bg-warning",
    icon: Clock,
  },
  sync_failed: {
    label: "Sync Failed",
    shortLabel: "Sync Failed",
    severity: "Warning",
    severityRank: 4,
    badge: "border-info-border bg-info-soft text-info glow-chip-incomplete",
    dot: "bg-info",
    icon: ShieldAlert,
  },
};

/** Strips leading "City (@handle) " prefix so the Details column doesn't repeat Column 1 */
function cleanAlertDetails(row: AlertRow): string {
  const raw = (row.message || "").trim();
  const escapedCity = row.city_name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const withHandle = row.username
    ? new RegExp(
        `^${escapedCity}\\s*\\(@${row.username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*`,
        "i"
      )
    : null;
  let cleaned = withHandle ? raw.replace(withHandle, "") : raw;
  cleaned = cleaned.replace(new RegExp(`^${escapedCity}\\s+`, "i"), "");
  if (!cleaned) return raw;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export default function AlertsPage() {
  const initialAlerts = getCachedJson<{
    alerts?: AlertRow[];
    pages?: PageOption[];
    summary?: AlertsSummary;
    isAdmin?: boolean;
  }>("/api/alerts?status=open");
  const [alerts, setAlerts] = useState<AlertRow[] | null>(
    initialAlerts?.alerts ?? null
  );
  const [pages, setPages] = useState<PageOption[]>(initialAlerts?.pages ?? []);
  const [summary, setSummary] = useState<AlertsSummary>(
    initialAlerts?.summary ?? {
      openTotal: 0,
      resolvedTotal: 0,
      allTotal: 0,
      affectedPagesOpen: 0,
      totalPages: 15,
      byTypeOpen: {
        missed_day: 0,
        token_expiring: 0,
        token_failed: 0,
        sync_failed: 0,
      },
    }
  );
  const [isAdmin, setIsAdmin] = useState(Boolean(initialAlerts?.isAdmin));

  // Filters & sorting
  const [statusFilter, setStatusFilter] = useState<StatusTab>("open");
  const [typeFilter, setTypeFilter] = useState<AlertType | "">("");
  const [pageFilter, setPageFilter] = useState<string>("");
  const [ownerFilter, setOwnerFilter] = useState<string>("");
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("all");
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState<SortCol>("created_at");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [pageSize, setPageSize] = useState<number>(25);
  const [pageNum, setPageNum] = useState<number>(1);

  // Actions & bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (isManualRefresh = false) => {
      const params = new URLSearchParams({ status: statusFilter });
      const url = `/api/alerts?${params.toString()}`;
      if (isManualRefresh) {
        setRefreshing(true);
        invalidateClientCache("/api/alerts");
      } else {
        const cached = getCachedJson<{
          alerts?: AlertRow[];
          pages?: PageOption[];
          summary?: AlertsSummary;
          isAdmin?: boolean;
        }>(url);
        if (cached) {
          setAlerts(cached.alerts || []);
          setPages(cached.pages || []);
          if (cached.summary) setSummary(cached.summary);
          setIsAdmin(Boolean(cached.isAdmin));
        }
      }
      try {
        const data = await fetchJsonCached<{
          alerts?: AlertRow[];
          pages?: PageOption[];
          summary?: AlertsSummary;
          isAdmin?: boolean;
        }>(url, { force: isManualRefresh, staleMs: 20_000 });
        setAlerts(data.alerts || []);
        setPages(data.pages || []);
        if (data.summary) setSummary(data.summary);
        setIsAdmin(Boolean(data.isAdmin));
        setSelectedIds(new Set());
      } finally {
        setRefreshing(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  // Reset pagination when filters change
  useEffect(() => {
    setPageNum(1);
  }, [statusFilter, typeFilter, pageFilter, ownerFilter, timeWindow, search, pageSize]);

  const ownerOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of pages) {
      if (p.owner_label?.trim()) set.add(p.owner_label.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [pages]);

  const filteredRows = useMemo(() => {
    if (!alerts) return [];
    const q = search.trim().toLowerCase();
    const nowMs = Date.now();
    const windowMs =
      timeWindow === "24h"
        ? 86_400_000
        : timeWindow === "7d"
          ? 7 * 86_400_000
          : timeWindow === "30d"
            ? 30 * 86_400_000
            : null;

    const list = alerts.filter((a) => {
      if (typeFilter && a.type !== typeFilter) return false;
      if (pageFilter && a.page_id !== pageFilter) return false;
      if (ownerFilter && (a.owner_label || "").trim() !== ownerFilter)
        return false;
      if (windowMs !== null) {
        const ageMs = nowMs - new Date(a.created_at).getTime();
        if (ageMs > windowMs) return false;
      }
      if (q) {
        const hay = `${a.city_name} ${a.username ?? ""} ${a.owner_label} ${TYPE_META[a.type].label} ${a.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortCol === "city_name") {
        return a.city_name.localeCompare(b.city_name) * dir;
      }
      if (sortCol === "type") {
        return (
          (TYPE_META[a.type].severityRank - TYPE_META[b.type].severityRank) *
          dir
        );
      }
      if (sortCol === "status") {
        const sa = a.resolved_at ? 1 : 0;
        const sb = b.resolved_at ? 1 : 0;
        return (sa - sb) * dir;
      }
      return (
        (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) *
        dir
      );
    });
  }, [
    alerts,
    typeFilter,
    pageFilter,
    ownerFilter,
    timeWindow,
    search,
    sortCol,
    sortDir,
  ]);

  // Counts per alert type within the current status tab (before type filter)
  const typeCountsInTab = useMemo(() => {
    const counts: Record<AlertType, number> = {
      missed_day: 0,
      token_expiring: 0,
      token_failed: 0,
      sync_failed: 0,
    };
    if (!alerts) return counts;
    for (const a of alerts) {
      counts[a.type] += 1;
    }
    return counts;
  }, [alerts]);

  const totalPagesNum = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePageNum = Math.min(pageNum, totalPagesNum);
  const pageRows = filteredRows.slice(
    (safePageNum - 1) * pageSize,
    safePageNum * pageSize
  );

  const hasActiveFilters = Boolean(
    typeFilter || pageFilter || ownerFilter || timeWindow !== "all" || search.trim()
  );

  const clearFilters = () => {
    setTypeFilter("");
    setPageFilter("");
    setOwnerFilter("");
    setTimeWindow("all");
    setSearch("");
  };

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir(col === "city_name" || col === "type" ? "asc" : "desc");
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected =
    pageRows.length > 0 && pageRows.every((r) => selectedIds.has(r.id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const r of pageRows) next.delete(r.id);
      } else {
        for (const r of pageRows) next.add(r.id);
      }
      return next;
    });
  };

  const toggleResolve = async (alert: AlertRow) => {
    setBusyId(alert.id);
    try {
      await fetch(`/api/alerts/${alert.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: alert.resolved_at === null }),
      });
      await load(false);
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkAction = async (resolved: boolean) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, resolved }),
      });
      await load(false);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      "City Page",
      "Instagram Handle",
      "Handler",
      "Alert Type",
      "Severity",
      "Details",
      "Detected At",
      "Status",
      "Resolved At",
    ];
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csvLines = [
      headers.join(","),
      ...filteredRows.map((r) =>
        [
          r.city_name,
          r.username ? `@${r.username}` : "",
          r.owner_label || "",
          TYPE_META[r.type].label,
          TYPE_META[r.type].severity,
          cleanAlertDetails(r),
          r.created_at,
          r.resolved_at ? "Resolved" : "Open",
          r.resolved_at ?? "",
        ]
          .map(escape)
          .join(",")
      ),
    ];
    const blob = new Blob([csvLines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clubx-tracker-alerts-${statusFilter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!alerts) return <PageSkeleton />;

  const tokenAlertsOpen =
    summary.byTypeOpen.token_failed + summary.byTypeOpen.token_expiring;

  return (
    <div className="space-y-4">
      {/* 1. Header Bar (unified 64px top navbar) */}
      <PageHeaderBar
        title="Alerts Inbox"
        badges={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
              summary.openTotal > 0
                ? "border-danger-border bg-danger-soft text-danger glow-chip-danger"
                : "border-success-border bg-success-soft text-success glow-chip-success"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                summary.openTotal > 0 ? "bg-danger" : "bg-success"
              }`}
            />
            {summary.openTotal} open
          </span>
        }
        subtitle={`Compliance misses, expiring or failed Meta tokens & sync errors across ${summary.totalPages} connected ${summary.totalPages === 1 ? "page" : "pages"}`}
        actions={
          <>
            <Link
              href="/settings?tab=alerts"
              className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Alert Rules
            </Link>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRows.length === 0}
              className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => load(true)}
              className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
          </>
        }
      />

      {/* 2. Compact 4-Card KPI Strip (Click any card to filter) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTypeFilter("");
          }}
          className={`group block w-full rounded-[14px] text-left transition duration-150 ${
            statusFilter === "open" && typeFilter === ""
              ? "ring-2 ring-primary-ring"
              : "hover:brightness-105"
          }`}
        >
          <MetricCard
            label="Open Alerts"
            value={summary.openTotal}
            badge={`${summary.affectedPagesOpen}/${summary.totalPages} pages`}
            subtext={`${summary.resolvedTotal} resolved in history`}
            icon={<Bell className="h-3.5 w-3.5" />}
            tone={summary.openTotal > 0 ? "danger" : "success"}
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTypeFilter((cur) => (cur === "missed_day" ? "" : "missed_day"));
          }}
          className={`group block w-full rounded-[14px] text-left transition duration-150 ${
            typeFilter === "missed_day"
              ? "ring-2 ring-danger"
              : "hover:brightness-105"
          }`}
        >
          <MetricCard
            label="Missed Daily Target"
            value={summary.byTypeOpen.missed_day}
            badge="High"
            subtext="Below 15 stories + 2 reels"
            icon={<Target className="h-3.5 w-3.5" />}
            tone="danger"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTypeFilter((cur) =>
              cur === "token_failed"
                ? "token_expiring"
                : cur === "token_expiring"
                  ? ""
                  : summary.byTypeOpen.token_failed > 0
                    ? "token_failed"
                    : "token_expiring"
            );
          }}
          className={`group block w-full rounded-[14px] text-left transition duration-150 ${
            typeFilter === "token_failed" || typeFilter === "token_expiring"
              ? "ring-2 ring-warning"
              : "hover:brightness-105"
          }`}
        >
          <MetricCard
            label="Token Health Alerts"
            value={tokenAlertsOpen}
            badge={`${summary.byTypeOpen.token_failed} failed · ${summary.byTypeOpen.token_expiring} expiring`}
            subtext="Reconnect in Settings → Accounts"
            icon={<KeyRound className="h-3.5 w-3.5" />}
            tone="warning"
          />
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("open");
            setTypeFilter((cur) =>
              cur === "sync_failed" ? "" : "sync_failed"
            );
          }}
          className={`group block w-full rounded-[14px] text-left transition duration-150 ${
            typeFilter === "sync_failed"
              ? "ring-2 ring-primary-ring"
              : "hover:brightness-105"
          }`}
        >
          <MetricCard
            label="Sync Errors"
            value={summary.byTypeOpen.sync_failed}
            badge="Sync Ops"
            subtext="Hourly API & insights syncs"
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            tone="accent"
          />
        </button>
      </div>

      {/* 3. Filter & Search Toolbar */}
      <div className="card-panel p-3.5 space-y-3">
        {/* Row 1: Search + Dropdown Filters + Status Switch */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[230px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search city page, @username, handler, or alert details..."
              className="input-dark w-full rounded-lg py-1.5 pl-8.5 pr-8 text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-subtle transition-colors duration-150 hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter by city page"
            value={pageFilter}
            onChange={(e) => setPageFilter(e.target.value)}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="">All Pages ({pages.length})</option>
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.city_name}
                {p.username ? ` (@${p.username})` : ""}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by handler"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="">All Handlers ({ownerOptions.length})</option>
            {ownerOptions.map((owner) => (
              <option key={owner} value={owner}>
                {owner}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by timeframe"
            value={timeWindow}
            onChange={(e) => setTimeWindow(e.target.value as TimeWindow)}
            className="input-dark rounded-lg px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="all">All Time</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>

          <div className="seg-group inline-flex items-center gap-0.5 text-xs">
            {(
              [
                { id: "open" as const, label: "Open", count: summary.openTotal },
                {
                  id: "resolved" as const,
                  label: "Resolved",
                  count: summary.resolvedTotal,
                },
                { id: "all" as const, label: "All", count: summary.allTotal },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
                  statusFilter === st.id ? "seg-item-active" : "seg-item"
                }`}
              >
                {st.label}
                <span
                  className={`text-[10.5px] tabular-nums ${
                    statusFilter === st.id ? "text-primary-light" : "text-fg-subtle"
                  }`}
                >
                  ({st.count})
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Quick Alert Type Pills + Clear + Bulk Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "" as const, label: "All Types", count: alerts.length },
                {
                  id: "missed_day" as const,
                  label: "Missed Target",
                  count: typeCountsInTab.missed_day,
                },
                {
                  id: "token_expiring" as const,
                  label: "Token Expiring",
                  count: typeCountsInTab.token_expiring,
                },
                {
                  id: "token_failed" as const,
                  label: "Token Failed",
                  count: typeCountsInTab.token_failed,
                },
                {
                  id: "sync_failed" as const,
                  label: "Sync Failed",
                  count: typeCountsInTab.sync_failed,
                },
              ] as const
            ).map((pill) => {
              const active = typeFilter === pill.id;
              return (
                <button
                  key={pill.id || "all"}
                  type="button"
                  onClick={() => setTypeFilter(pill.id)}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                    active ? "chip-filter-active" : "chip-filter"
                  }`}
                >
                  {pill.label}
                  <span
                    className={`tabular-nums text-[10.5px] ${
                      active ? "text-on-accent-muted" : "text-fg-subtle"
                    }`}
                  >
                    ({pill.count})
                  </span>
                </button>
              );
            })}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 rounded-full border border-transparent px-2 py-1 text-[11.5px] font-semibold text-primary-light transition-colors duration-150 hover:bg-primary-soft hover:text-fg"
              >
                <X className="h-3 w-3" />
                Reset filters
              </button>
            )}
          </div>

          {isAdmin && selectedIds.size > 0 && (
            <div className="glow-border glow-2 flex items-center gap-2 rounded-lg border border-border bg-surface-2 px-2.5 py-1">
              <span className="text-xs font-semibold tabular-nums text-fg-muted">
                {selectedIds.size} selected
              </span>
              {statusFilter !== "resolved" && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction(true)}
                  className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Resolve Selected
                </button>
              )}
              {statusFilter !== "open" && (
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => handleBulkAction(false)}
                  className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reopen Selected
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 4. Structured Rows & Columns Alert Table */}
      {filteredRows.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title={
            statusFilter === "open" && !hasActiveFilters
              ? "All clear — zero open alerts"
              : "No alerts match your current filters"
          }
          description={
            hasActiveFilters
              ? "Try clearing your search or category filters to see other alerts."
              : "Every connected Instagram page is healthy. Manage rules anytime in Settings → Alerts."
          }
        />
      ) : (
        <div className="card-surface overflow-hidden">
          {/* Table Header Bar */}
          <div className="glow-edge-b flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2 px-5 py-3">
            <div className="text-xs font-semibold text-fg">
              Alert Queue{" "}
              <span className="font-normal text-fg-muted">
                &mdash; Showing{" "}
                <strong className="font-semibold tabular-nums text-fg">
                  {(safePageNum - 1) * pageSize + 1}–
                  {Math.min(safePageNum * pageSize, filteredRows.length)}
                </strong>{" "}
                of{" "}
                <strong className="font-semibold tabular-nums text-fg">
                  {filteredRows.length}
                </strong>{" "}
                {statusFilter === "all" ? "" : `${statusFilter} `}alerts
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <span>Rows:</span>
              <select
                aria-label="Rows per page"
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="input-dark rounded-md px-2 py-1 text-xs font-semibold tabular-nums"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  {isAdmin && (
                    <th className="w-[40px] pl-4 pr-2 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all visible alerts"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-border-strong accent-primary"
                      />
                    </th>
                  )}
                  <th className="w-[185px] px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("city_name")}
                      className="inline-flex items-center gap-1 uppercase transition-colors duration-150 hover:text-fg"
                    >
                      Page &amp; Handler
                      <ArrowUpDown className="h-3 w-3 text-fg-subtle" />
                    </button>
                  </th>
                  <th className="w-[155px] px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("type")}
                      className="inline-flex items-center gap-1 uppercase transition-colors duration-150 hover:text-fg"
                    >
                      Alert Type
                      <ArrowUpDown className="h-3 w-3 text-fg-subtle" />
                    </button>
                  </th>
                  <th className="px-3 py-3">Alert Details</th>
                  <th className="w-[110px] px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("created_at")}
                      className="inline-flex items-center gap-1 uppercase transition-colors duration-150 hover:text-fg"
                    >
                      Detected
                      <ArrowUpDown className="h-3 w-3 text-fg-subtle" />
                    </button>
                  </th>
                  <th className="w-[95px] px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("status")}
                      className="inline-flex items-center gap-1 uppercase transition-colors duration-150 hover:text-fg"
                    >
                      Status
                      <ArrowUpDown className="h-3 w-3 text-fg-subtle" />
                    </button>
                  </th>
                  <th className="w-[165px] pl-3 pr-5 py-3 text-right">
                    Action
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-border bg-surface">
                {pageRows.map((a) => {
                  const meta = TYPE_META[a.type];
                  const Icon = meta.icon;
                  const isResolved = a.resolved_at !== null;
                  const isChecked = selectedIds.has(a.id);
                  const needsReconnect =
                    a.type === "token_expiring" ||
                    a.type === "token_failed" ||
                    a.type === "sync_failed";

                  return (
                    <tr
                      key={a.id}
                      className={`transition-colors duration-150 ${
                        isChecked
                          ? "bg-primary-soft hover:bg-surface-3"
                          : isResolved
                            ? "bg-surface-2-dim opacity-80 hover:bg-surface-3"
                            : "bg-surface hover:bg-surface-3"
                      }`}
                    >
                      {isAdmin && (
                        <td className="pl-4 pr-2 py-3 align-middle">
                          <input
                            type="checkbox"
                            aria-label={`Select alert for ${a.city_name}`}
                            checked={isChecked}
                            onChange={() => toggleSelectRow(a.id)}
                            className="h-3.5 w-3.5 cursor-pointer rounded border-border-strong accent-primary"
                          />
                        </td>
                      )}

                      {/* Column 1: Page & Handler */}
                      <td className="px-3 py-3 align-middle">
                        <Link
                          href={`/pages/${a.page_id}`}
                          className="block truncate text-[13px] font-semibold text-fg transition-colors duration-150 hover:text-primary-light"
                        >
                          {a.city_name}
                        </Link>
                        <div className="truncate text-[11px] text-fg-muted">
                          {a.username ? `@${a.username}` : "Unlinked"}
                          {a.owner_label ? ` · ${a.owner_label}` : ""}
                        </div>
                      </td>

                      {/* Column 2: Alert Type + Severity */}
                      <td className="px-3 py-3 align-middle">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${meta.badge}`}
                        >
                          <Icon className="h-3 w-3 shrink-0" />
                          {meta.shortLabel}
                        </span>
                        <div className="mt-0.5 pl-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                          {meta.severity}
                        </div>
                      </td>

                      {/* Column 3: Concise Alert Details */}
                      <td className="px-3 py-3 align-middle">
                        <p className="text-xs leading-snug text-fg-muted">
                          {cleanAlertDetails(a)}
                        </p>
                      </td>

                      {/* Column 4: Detected Time */}
                      <td className="px-3 py-3 align-middle whitespace-nowrap">
                        <div className="text-xs font-semibold tabular-nums text-fg">
                          {formatRelativeTime(a.created_at)}
                        </div>
                        <div className="text-[10.5px] tabular-nums text-fg-subtle">
                          {formatDateShort(a.created_at)}
                        </div>
                      </td>

                      {/* Column 5: Status */}
                      <td className="px-3 py-3 align-middle whitespace-nowrap">
                        {isResolved ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success glow-chip-success">
                            <CheckCircle2 className="h-3 w-3 text-success" />
                            Resolved
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger glow-chip-danger">
                            <span className="h-1.5 w-1.5 rounded-full bg-danger" />
                            Open
                          </span>
                        )}
                      </td>

                      {/* Column 6: Actions */}
                      <td className="pl-3 pr-5 py-3 align-middle text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {needsReconnect && !isResolved && (
                            <Link
                              href="/settings?tab=accounts"
                              title="Fix or reconnect token in Settings → Accounts"
                              className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold"
                            >
                              <Wrench className="h-3 w-3" />
                              Fix
                            </Link>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => toggleResolve(a)}
                              className="btn-secondary-dark inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold"
                            >
                              {isResolved ? (
                                <>
                                  <RotateCcw className="h-3 w-3" />
                                  Reopen
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="h-3 w-3" />
                                  Resolve
                                </>
                              )}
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

          {/* Pagination Footer */}
          {totalPagesNum > 1 && (
            <div className="glow-edge-t flex items-center justify-between border-t border-border bg-surface-2 px-5 py-3 text-xs text-fg-muted">
              <span className="tabular-nums">
                Page {safePageNum} of {totalPagesNum}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  className="btn-secondary-dark rounded-md px-2.5 py-1 font-semibold"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePageNum >= totalPagesNum}
                  onClick={() =>
                    setPageNum((p) => Math.min(totalPagesNum, p + 1))
                  }
                  className="btn-secondary-dark rounded-md px-2.5 py-1 font-semibold"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
