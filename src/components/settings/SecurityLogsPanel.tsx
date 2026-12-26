"use client";

import {
  Activity,
  CheckCircle2,
  Database,
  FileText,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { AuditLog, SyncLog, TokenLog } from "@/lib/db/types";
import { formatDateShort, formatRelativeTime } from "@/lib/format";

interface EnrichedTokenLog extends TokenLog {
  city_name: string;
  username: string | null;
}

interface EnrichedSyncLog extends SyncLog {
  city_name: string;
  username: string | null;
}

interface SecurityLogsResponse {
  posture: {
    storageEngine:
      | "neon_postgres"
      | "local_live"
      | "local_demo"
      | "unconfigured";
    encryption: string;
    encryptionReady: boolean;
    encryptionPlaceholderWarning: boolean;
    rlsEnforced: boolean;
    appendOnlyAuditLogs: boolean;
    perPageEnvVarsRequired: boolean;
    connectedPagesCount: number;
    totalPagesCount: number;
  };
  auditLogs: AuditLog[];
  tokenLogs: EnrichedTokenLog[];
  syncLogs: EnrichedSyncLog[];
}

type LogView = "audit" | "tokens" | "sync";

function formatActionLabel(action: string): { label: string; style: string } {
  if (action.startsWith("page.token_")) {
    return {
      label: action.replace("page.", "").replace(/_/g, " "),
      style: "border-primary-border bg-primary-soft text-primary-light",
    };
  }
  if (action.startsWith("page.")) {
    return {
      label: action.replace("page.", "page ").replace(/_/g, " "),
      style: "border-border-strong bg-surface-2 text-fg-muted",
    };
  }
  if (action.startsWith("super_admin.")) {
    return {
      label: action.replace("super_admin.", "super admin ").replace(/_/g, " "),
      style: "border-success-border bg-success-soft text-success",
    };
  }
  if (action.startsWith("cron.") || action.startsWith("sync.")) {
    return {
      label: action.replace(/[._]/g, " "),
      style: "border-warning-border bg-warning-soft text-warning",
    };
  }
  if (action.startsWith("auth.")) {
    return {
      label: action.replace("auth.", "auth ").replace(/_/g, " "),
      style: "border-danger-border bg-danger-soft text-danger",
    };
  }
  return {
    label: action.replace(/[._]/g, " "),
    style: "border-border-strong bg-surface-2 text-fg-muted",
  };
}

export function SecurityLogsPanel() {
  const [data, setData] = useState<SecurityLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState<LogView>("audit");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/audit-logs?limit=80", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load security logs");
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load security logs."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(false);
  }, [load]);

  if (loading) {
    return (
      <div className="card-surface p-8 text-center text-xs text-fg-muted">
        Loading Neon Postgres vault posture &amp; append-only audit logs...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-danger-border bg-danger-soft p-5 text-xs text-danger">
        {error || "Unable to load security logs."}
      </div>
    );
  }

  const { posture, auditLogs, tokenLogs, syncLogs } = data;
  const isNeonLive = posture.storageEngine === "neon_postgres";
  const isLocalLive = posture.storageEngine === "local_live";

  return (
    <div className="space-y-5">
      {/* Card 1: Vault Security & Render Storage Posture */}
      <div className="card-surface overflow-hidden">
        <div className="glow-edge-b flex flex-col gap-3 border-b border-border bg-surface-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-fg">
                Neon Postgres Vault &amp; Render Security Posture
              </h2>
              <p className="mt-0.5 text-xs text-fg-muted">
                Every page&apos;s handler, city, IG Account ID, and encrypted Meta access token lives in Postgres — zero per-page environment variables required on Render.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-full border px-3 py-1 text-[11px] font-semibold sm:self-center ${
              isNeonLive
                ? "border-success-border bg-success-soft text-success"
                : isLocalLive
                  ? "border-primary-border bg-primary-soft text-primary-light"
                  : "border-warning-border bg-warning-soft text-warning"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isNeonLive
                  ? "dot-live-glow"
                  : isLocalLive
                    ? "bg-primary"
                    : "bg-warning"
              }`}
            />
            {isNeonLive
              ? "Neon Postgres Active"
              : isLocalLive
                ? "Live Meta API · Local Vault (Connect Neon for Render)"
                : "Local Demo Store (Connect Neon for Render)"}
          </span>
        </div>

        <div className="space-y-3.5 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="glow-border glow-2 glow-hover rounded-xl border border-border bg-surface-2 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                  Database Storage
                </span>
                <Database className="h-3.5 w-3.5 text-primary" />
              </div>
              <div className="mt-1.5 text-sm font-semibold text-fg">
                {isNeonLive
                  ? "Neon Postgres"
                  : isLocalLive
                    ? "Live Local Vault"
                    : "Local Demo Mode"}
              </div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                {posture.connectedPagesCount}/{posture.totalPagesCount} pages encrypted in DB
              </div>
            </div>

            <div className="glow-border glow-2 glow-hover rounded-xl border border-border bg-surface-2 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                  Token Encryption
                </span>
                <Lock className="h-3.5 w-3.5 text-success" />
              </div>
              <div className="mt-1.5 text-sm font-semibold text-fg">
                {posture.encryption}
              </div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                Random 96-bit IV · Auth-tagged · Zero leak
              </div>
            </div>

            <div className="glow-border glow-2 glow-hover rounded-xl border border-primary-border bg-primary-soft p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-primary-light">
                  Per-Page Env Vars
                </span>
                <Server className="h-3.5 w-3.5 text-primary" />
              </div>
              <div className="mt-1.5 text-sm font-semibold text-fg">
                Zero Needed
              </div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                1 master key on Render · Add 50+ pages in UI
              </div>
            </div>

            <div className="glow-border glow-2 glow-hover rounded-xl border border-border bg-surface-2 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">
                  DB Defense &amp; Logs
                </span>
                <FileText className="h-3.5 w-3.5 text-success" />
              </div>
              <div className="mt-1.5 text-sm font-semibold text-fg">
                RLS + Append-Only
              </div>
              <div className="mt-0.5 text-[11px] text-fg-muted">
                Auto-redacted errors · Tamper-proof audit
              </div>
            </div>
          </div>

          {posture.encryptionPlaceholderWarning && (
            <div className="glow-border glow-warning flex items-center gap-2 rounded-lg border border-warning-border bg-warning-soft px-3.5 py-2 text-xs text-warning">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                Local dev is using the example{" "}
                <code className="font-mono font-semibold">ENCRYPTION_KEY</code>. On Render,{" "}
                <code className="font-mono font-semibold">render.yaml</code> automatically generates a unique 256-bit key and refuses placeholder keys in production.
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Card 2: Append-Only Security, Token & Sync Logs */}
      <div className="card-surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-border bg-surface-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="seg-group inline-flex flex-wrap items-center gap-1">
            {(
              [
                {
                  id: "audit" as const,
                  label: "Security Audit",
                  count: auditLogs.length,
                  icon: ShieldCheck,
                },
                {
                  id: "tokens" as const,
                  label: "Token Vault",
                  count: tokenLogs.length,
                  icon: KeyRound,
                },
                {
                  id: "sync" as const,
                  label: "Sync Jobs",
                  count: syncLogs.length,
                  icon: Activity,
                },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = view === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setView(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    active ? "seg-item-active" : "seg-item"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                  <span
                    className={`rounded-full px-1.5 py-0.25 text-[10px] tabular-nums ${
                      active
                        ? "bg-primary-strong text-on-accent"
                        : "bg-surface-3 text-fg-muted"
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => load(true)}
            className="btn-secondary-dark inline-flex items-center gap-1.5 self-start rounded-lg px-3 py-1.5 text-xs font-semibold sm:self-center"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh Logs
          </button>
        </div>

        <div className="overflow-x-auto">
          {view === "audit" && (
            <table className="w-full text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="px-5 py-3">Time</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Details (Tokens Redacted)</th>
                  <th className="px-4 py-3">IP</th>
                  <th className="px-5 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-8 text-center text-xs text-fg-muted"
                    >
                      No security audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => {
                    const badge = formatActionLabel(log.action);
                    return (
                      <tr
                        key={log.id}
                        className="transition-colors duration-150 hover:bg-surface-3"
                      >
                        <td className="whitespace-nowrap px-5 py-3 text-fg-muted">
                          <div className="font-medium text-fg">
                            {formatRelativeTime(log.created_at)}
                          </div>
                          <div className="text-[10.5px] text-fg-subtle">
                            {formatDateShort(log.created_at)}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11.5px] text-fg-muted">
                          {log.actor_email || log.actor_id || "system"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold capitalize ${badge.style}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="max-w-md px-4 py-3 text-xs text-fg-muted">
                          {log.summary}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-fg-subtle">
                          {log.ip_address || "—"}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right">
                          {log.ok ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-[10.5px] font-semibold text-success">
                              <CheckCircle2 className="h-3 w-3" />
                              OK
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-[10.5px] font-semibold text-danger">
                              <XCircle className="h-3 w-3" />
                              Blocked / Failed
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {view === "tokens" && (
            <table className="w-full text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="px-5 py-3">Time</th>
                  <th className="px-4 py-3">Page</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-5 py-3">Detail (Redacted)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {tokenLogs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-5 py-8 text-center text-xs text-fg-muted"
                    >
                      No token vault events yet.
                    </td>
                  </tr>
                ) : (
                  tokenLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      <td className="whitespace-nowrap px-5 py-3 text-fg-muted">
                        {formatRelativeTime(log.at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="font-semibold text-fg">
                          {log.city_name}
                        </span>
                        {log.username && (
                          <span className="ml-1.5 text-[11px] text-fg-subtle">
                            @{log.username}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10.5px] font-semibold capitalize ${
                            log.action === "fail"
                              ? "border-danger-border bg-danger-soft text-danger"
                              : log.action === "expire_warning"
                                ? "border-warning-border bg-warning-soft text-warning"
                                : "border-success-border bg-success-soft text-success"
                          }`}
                        >
                          {log.action.replace("_", " ")}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-fg-muted">
                        {log.detail || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {view === "sync" && (
            <table className="w-full text-left text-[12.5px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                  <th className="px-5 py-3">Time</th>
                  <th className="px-4 py-3">Page</th>
                  <th className="px-4 py-3">Job</th>
                  <th className="px-4 py-3">Items</th>
                  <th className="px-5 py-3">Result / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {syncLogs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-5 py-8 text-center text-xs text-fg-muted"
                    >
                      No sync logs yet.
                    </td>
                  </tr>
                ) : (
                  syncLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors duration-150 hover:bg-surface-3"
                    >
                      <td className="whitespace-nowrap px-5 py-3 text-fg-muted">
                        {formatRelativeTime(log.finished_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-fg">
                        {log.city_name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-fg-muted">
                        {log.job}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-fg">
                        {log.items_fetched}
                      </td>
                      <td className="px-5 py-3 text-xs">
                        {log.ok ? (
                          <span className="inline-flex items-center gap-1 font-medium text-success">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Synced cleanly
                          </span>
                        ) : (
                          <span className="text-danger">
                            {log.error || "Sync failed"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
