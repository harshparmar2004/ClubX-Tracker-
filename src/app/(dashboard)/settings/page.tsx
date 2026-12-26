"use client";

import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Instagram,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  Trash2,
  Upload,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { AddVerifyAccountCard } from "@/components/settings/AddVerifyAccountCard";
import { EditPageDrawer } from "@/components/settings/EditPageDrawer";
import { SecurityLogsPanel } from "@/components/settings/SecurityLogsPanel";
import { ModalDrawer } from "@/components/ui/ModalDrawer";
import { PageSkeleton } from "@/components/ui/Skeleton";
import { PageStatusChip } from "@/components/ui/StatusChip";
import type {
  AlertRules,
  AppConfigPublic,
  PageSafe,
  Profile,
} from "@/lib/db/types";
import { formatDateShort, formatRelativeTime } from "@/lib/format";
import type { AccountPermissionsReport } from "@/lib/instagram/types";
import {
  formatHourLabel12h,
  getCycleWindowForMonth,
  getPartsInTimezone,
} from "@/lib/metrics/timezone";

type TabId = "meta" | "accounts" | "sync" | "alerts" | "team" | "security";

interface EnrichedPage extends PageSafe {
  token_days_left: number | null;
  effective_story_min: number;
  effective_reel_min: number;
}

const COMMON_TIMEZONES: Array<{ value: string; label: string }> = [
  { value: "Asia/Kolkata", label: "IST — Asia/Kolkata (UTC+5:30)" },
  { value: "Asia/Dubai", label: "GST — Asia/Dubai (UTC+4:00)" },
  { value: "Asia/Singapore", label: "SGT — Asia/Singapore (UTC+8:00)" },
  { value: "Europe/London", label: "UK — Europe/London" },
  { value: "Europe/Paris", label: "CET — Europe/Paris" },
  { value: "America/New_York", label: "US Eastern — America/New_York" },
  { value: "America/Chicago", label: "US Central — America/Chicago" },
  { value: "America/Denver", label: "US Mountain — America/Denver" },
  { value: "America/Los_Angeles", label: "US Pacific — America/Los_Angeles" },
  { value: "UTC", label: "UTC (Universal Time)" },
];

const CUTOFF_HOUR_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 18, label: "6:00 PM" },
  { value: 19, label: "7:00 PM" },
  { value: 20, label: "8:00 PM" },
  { value: 21, label: "9:00 PM" },
  { value: 22, label: "10:00 PM (Recommended)" },
  { value: 23, label: "11:00 PM" },
  { value: 24, label: "12:00 AM (Midnight)" },
];

const MANAGER_REVIEW_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "21:30", label: "9:30 PM" },
  { value: "22:00", label: "10:00 PM" },
  { value: "22:30", label: "10:30 PM (Recommended)" },
  { value: "23:00", label: "11:00 PM" },
  { value: "23:30", label: "11:30 PM" },
  { value: "00:00", label: "12:00 AM (Midnight)" },
];

function SettingsContent() {
  const searchParams = useSearchParams();
  const rawInitialTab = searchParams.get("tab") || "meta";
  const normalizedInitialTab: TabId =
    rawInitialTab === "admins"
      ? "team"
      : (["meta", "accounts", "sync", "alerts", "team", "security"].includes(rawInitialTab)
          ? (rawInitialTab as TabId)
          : "meta");
  const oauthStatus = searchParams.get("oauth_status");
  const oauthMessage = searchParams.get("oauth_message");

  const [tab, setTab] = useState<TabId>(normalizedInitialTab);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [config, setConfig] = useState<AppConfigPublic | null>(null);
  const [pages, setPages] = useState<EnrichedPage[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string>("");

  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(
    oauthStatus && oauthMessage
      ? {
          kind: oauthStatus === "success" ? "success" : "error",
          text: oauthMessage,
        }
      : null
  );

  // Meta App form state
  const [metaAppId, setMetaAppId] = useState("");
  const [metaAppSecretInput, setMetaAppSecretInput] = useState("");
  const [redirectUri, setRedirectUri] = useState("");
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);

  // Sync Rules form state
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [dailyCutoffHour, setDailyCutoffHour] = useState(22);
  const [managerReviewTime, setManagerReviewTime] = useState("22:30");
  const [graceHours, setGraceHours] = useState(0);
  const [syncFrequency, setSyncFrequency] = useState(60);
  const [defaultStoryMin, setDefaultStoryMin] = useState(15);
  const [defaultReelMin, setDefaultReelMin] = useState(2);
  const [overrides, setOverrides] = useState<
    Record<
      string,
      {
        story_min: string;
        reel_min: string;
        monthly_views_target: string;
      }
    >
  >({});
  const [savingSyncRules, setSavingSyncRules] = useState(false);

  // Alert Rules state
  const [alertRules, setAlertRules] = useState<AlertRules>({
    missed_day: true,
    token_expiring: true,
    token_failed: true,
    sync_failed: true,
  });
  const [savedAlertRules, setSavedAlertRules] = useState<AlertRules>({
    missed_day: true,
    token_expiring: true,
    token_failed: true,
    sync_failed: true,
  });
  const [openAlertCounts, setOpenAlertCounts] = useState<Record<keyof AlertRules, number>>({
    missed_day: 0,
    token_expiring: 0,
    token_failed: 0,
    sync_failed: 0,
  });
  const [savingAlerts, setSavingAlerts] = useState(false);

  // Super Admin access form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviting, setInviting] = useState(false);
  const [copiedAdminEmail, setCopiedAdminEmail] = useState<string | null>(null);

  // Add / Connect Account side panel
  const [connectDrawerOpen, setConnectDrawerOpen] = useState(false);
  const [connectMode, setConnectMode] = useState<"oauth" | "manual">("oauth");
  const [targetPageId, setTargetPageId] = useState<string>("");
  const [accCityName, setAccCityName] = useState("");
  const [accOwnerLabel, setAccOwnerLabel] = useState("");
  const [manualToken, setManualToken] = useState("");
  const [exchangeLong, setExchangeLong] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [connectFeedback, setConnectFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  // Edit Account drawer (all-in-one identity, handle, IG ID, token rotation & delete)
  const [editingPage, setEditingPage] = useState<EnrichedPage | null>(null);

  // CSV Bulk Import drawer
  const [csvDrawerOpen, setCsvDrawerOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    "city_name,owner_label\nSan Diego,Kira Flores\nMinneapolis,Owen Brooks\nTampa,Nadia Ross"
  );
  const [importingCsv, setImportingCsv] = useState(false);

  // Permissions Check panel
  const [permDrawerPage, setPermDrawerPage] = useState<EnrichedPage | null>(null);
  const [permReport, setPermReport] = useState<AccountPermissionsReport | null>(null);
  const [checkingPerms, setCheckingPerms] = useState(false);

  // Per-row busy state
  const [busyPageAction, setBusyPageAction] = useState<string | null>(null);
  const [inlineEditPage, setInlineEditPage] = useState<EnrichedPage | null>(null);

  const handleSwitchToAdmin = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.href = "/login";
  };

  const loadAll = useCallback(async () => {
    try {
      const [metaRes, pagesRes, teamRes, alertsRes] = await Promise.all([
        fetch("/api/settings/meta-app").then((r) => r.json()),
        fetch("/api/pages").then((r) => r.json()),
        fetch("/api/settings/team").then((r) => r.json()),
        fetch("/api/alerts?status=open")
          .then((r) => (r.ok ? r.json() : { alerts: [] }))
          .catch(() => ({ alerts: [] })),
      ]);

      const cfg: AppConfigPublic = metaRes.config;
      setConfig(cfg);
      setIsAdmin(Boolean(metaRes.isAdmin));
      setMetaAppId(cfg.meta_app_id || "");
      setRedirectUri(cfg.redirect_uri || "");
      setTimezone(cfg.timezone);
      setDailyCutoffHour(cfg.daily_cutoff_hour ?? 22);
      setManagerReviewTime(cfg.manager_review_time || "22:30");
      setGraceHours(cfg.day_grace_hours);
      setSyncFrequency(cfg.sync_frequency_minutes);
      setDefaultStoryMin(cfg.default_story_min);
      setDefaultReelMin(cfg.default_reel_min);
      setAlertRules(cfg.alert_rules);
      setSavedAlertRules(cfg.alert_rules);

      const countsByType: Record<keyof AlertRules, number> = {
        missed_day: 0,
        token_expiring: 0,
        token_failed: 0,
        sync_failed: 0,
      };
      for (const a of (alertsRes.alerts || []) as Array<{ type?: keyof AlertRules }>) {
        if (a.type && a.type in countsByType) {
          countsByType[a.type] += 1;
        }
      }
      setOpenAlertCounts(countsByType);

      const loadedPages: EnrichedPage[] = pagesRes.pages || [];
      setPages(loadedPages);
      const ovMap: Record<
        string,
        { story_min: string; reel_min: string; monthly_views_target: string }
      > = {};
      for (const p of loadedPages) {
        ovMap[p.id] = {
          story_min: p.story_min !== null ? String(p.story_min) : "",
          reel_min: p.reel_min !== null ? String(p.reel_min) : "",
          monthly_views_target:
            p.monthly_views_target !== null
              ? String(p.monthly_views_target)
              : "",
        };
      }
      setOverrides(ovMap);

      setProfiles(teamRes.profiles || []);
      setCurrentUserId(teamRes.currentUserId || "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const showToast = (kind: "success" | "error", text: string) => {
    setToast({ kind, text });
  };

  // --- Meta App Actions ---
  const handleSaveMetaApp = async (e: FormEvent) => {
    e.preventDefault();
    setSavingMeta(true);
    try {
      const res = await fetch("/api/settings/meta-app", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          meta_app_id: metaAppId,
          meta_app_secret: metaAppSecretInput || undefined,
          redirect_uri: redirectUri,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save Meta App config");
      setConfig(data.config);
      setMetaAppSecretInput("");
      setRevealedSecret(null);
      showToast("success", "Meta App settings saved & encrypted at rest.");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleToggleRevealSecret = async () => {
    if (revealedSecret !== null) {
      setRevealedSecret(null);
      return;
    }
    const res = await fetch("/api/settings/meta-app?action=reveal", {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      showToast("error", data.error || "Unable to reveal secret");
      return;
    }
    setRevealedSecret(data.meta_app_secret || "");
  };

  const handleCopyRedirect = () => {
    navigator.clipboard.writeText(redirectUri);
    setCopiedRedirect(true);
    setTimeout(() => setCopiedRedirect(false), 2000);
  };

  // --- Account Actions ---
  const openConnectDrawer = (page?: EnrichedPage) => {
    setTargetPageId(page?.id || "");
    setAccCityName(page?.city_name || "");
    setAccOwnerLabel(page?.owner_label || "");
    setManualToken("");
    setConnectFeedback(null);
    setConnectMode("oauth");
    setConnectDrawerOpen(true);
  };

  const handleStartOAuth = async () => {
    setConnecting(true);
    setConnectFeedback(null);
    try {
      const res = await fetch("/api/instagram/oauth/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId: targetPageId || undefined,
          cityName: accCityName,
          ownerLabel: accOwnerLabel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start Instagram OAuth");
      window.location.href = data.authorizeUrl;
    } catch (err) {
      setConnectFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "OAuth error",
      });
      setConnecting(false);
    }
  };

  const handleManualTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    setConnectFeedback(null);
    try {
      const res = await fetch("/api/instagram/manual-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId: targetPageId || undefined,
          cityName: accCityName,
          ownerLabel: accOwnerLabel,
          accessToken: manualToken,
          exchangeForLongLived: exchangeLong,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Token validation failed");
      }
      setConnectFeedback({
        kind: "success",
        text: data.verified.never_expires
          ? `Validated @${data.verified.username} (${data.verified.account_type}). Unified Login SUAT encrypted & stored (never expires).`
          : `Validated @${data.verified.username} (${data.verified.account_type}). Token encrypted & stored (expires ${formatDateShort(data.verified.expires_at)}).`,
      });
      setManualToken("");
      await loadAll();
    } catch (err) {
      setConnectFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Validation failed",
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleTestConnection = async (page: EnrichedPage) => {
    setBusyPageAction(`test:${page.id}`);
    try {
      const res = await fetch(`/api/pages/${page.id}/test`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast("error", `${page.city_name}: ${data.error || "Connection failed"}`);
      } else {
        showToast("success", `${page.city_name}: ${data.message}`);
      }
      await loadAll();
    } finally {
      setBusyPageAction(null);
    }
  };

  const handleSyncNow = async (page: EnrichedPage) => {
    setBusyPageAction(`sync:${page.id}`);
    try {
      const res = await fetch(`/api/pages/${page.id}/sync`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast("error", `${page.city_name} sync failed: ${data.error}`);
      } else {
        showToast(
          "success",
          `${page.city_name} synced: ${data.storiesSeen} stories seen (${data.storiesNew} new), ${data.reelsSnapshotted} reel snapshot(s).`
        );
      }
      await loadAll();
    } finally {
      setBusyPageAction(null);
    }
  };

  const handleTogglePause = async (page: EnrichedPage) => {
    const nextStatus = page.status === "paused" ? "active" : "paused";
    setBusyPageAction(`pause:${page.id}`);
    try {
      const res = await fetch(`/api/pages/${page.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) throw new Error("Failed to update status");
      showToast(
        "success",
        `${page.city_name} is now ${nextStatus}.`
      );
      await loadAll();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyPageAction(null);
    }
  };

  const handleDeletePage = async (page: EnrichedPage) => {
    if (!window.confirm(`Remove ${page.city_name} and its tracking records?`)) {
      return;
    }
    setBusyPageAction(`del:${page.id}`);
    try {
      const res = await fetch(`/api/pages/${page.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove page");
      showToast("success", `Removed ${page.city_name}.`);
      await loadAll();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusyPageAction(null);
    }
  };

  const handleImportCsv = async (e: FormEvent) => {
    e.preventDefault();
    setImportingCsv(true);
    try {
      const res = await fetch("/api/pages/import-csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv: csvText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Import failed");
      showToast("success", `Imported ${data.count} city page(s).`);
      setCsvDrawerOpen(false);
      await loadAll();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Import failed");
    } finally {
      setImportingCsv(false);
    }
  };

  const handleOpenPermissions = async (page: EnrichedPage) => {
    setPermDrawerPage(page);
    setPermReport(null);
    setCheckingPerms(true);
    try {
      const res = await fetch(`/api/pages/${page.id}/permissions`);
      const data = await res.json();
      setPermReport(data);
    } finally {
      setCheckingPerms(false);
    }
  };

  // --- Sync Rules Actions ---
  const handleSaveSyncRules = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSyncRules(true);
    try {
      const page_overrides = pages.map((p) => {
        const ov = overrides[p.id];
        return {
          id: p.id,
          story_min: ov?.story_min ? Number(ov.story_min) : null,
          reel_min: ov?.reel_min ? Number(ov.reel_min) : null,
          monthly_views_target: ov?.monthly_views_target
            ? Number(ov.monthly_views_target)
            : null,
        };
      });

      const res = await fetch("/api/settings/sync-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timezone,
          daily_cutoff_hour: Number(dailyCutoffHour),
          manager_review_time: managerReviewTime,
          day_grace_hours: Number(graceHours),
          month_start_day: 1,
          sync_frequency_minutes: Number(syncFrequency),
          default_story_min: Number(defaultStoryMin),
          default_reel_min: Number(defaultReelMin),
          page_overrides,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save sync rules");
      showToast("success", "Sync rules, minimums, and per-page targets saved.");
      await loadAll();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingSyncRules(false);
    }
  };

  // --- Alert Rules Actions ---
  const handleSaveAlerts = async () => {
    setSavingAlerts(true);
    try {
      const res = await fetch("/api/settings/alert-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(alertRules),
      });
      if (!res.ok) throw new Error("Failed to save alert rules");
      setSavedAlertRules({ ...alertRules });
      showToast("success", "Alert preferences updated.");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Save failed");
    } finally {
      setSavingAlerts(false);
    }
  };

  // --- Super Admin Access Actions ---
  const handleGrantSuperAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setInviting(true);
    try {
      const res = await fetch("/api/settings/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail,
          name: inviteName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to grant Super Admin access");
      const count = Number(data.addedCount || 1);
      setInviteEmail("");
      setInviteName("");
      showToast(
        "success",
        count > 1
          ? `Granted Super Admin access to ${count} email addresses.`
          : `Granted Super Admin access to ${data.profile.email}.`
      );
      await loadAll();
    } catch (err) {
      showToast(
        "error",
        err instanceof Error ? err.message : "Failed to grant access"
      );
    } finally {
      setInviting(false);
    }
  };

  const handleRevokeSuperAdmin = async (profile: Profile) => {
    if (
      !window.confirm(
        `Revoke Super Admin access for ${profile.name} (${profile.email})? They will immediately lose access to PageTracker.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/settings/team/${profile.id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      showToast("success", `Revoked Super Admin access for ${profile.email}.`);
      await loadAll();
    } else {
      const d = await res.json();
      showToast("error", d.error || "Unable to revoke access");
    }
  };

  const handleCopyAdminEmail = async (email: string) => {
    await navigator.clipboard.writeText(email);
    setCopiedAdminEmail(email);
    setTimeout(() => {
      setCopiedAdminEmail((cur) => (cur === email ? null : cur));
    }, 1800);
  };

  if (loading || !config) return <PageSkeleton />;

  const TABS: Array<{ id: TabId; label: string; icon: typeof KeyRound }> = [
    { id: "meta", label: "Meta App", icon: KeyRound },
    { id: "accounts", label: "Accounts", icon: Instagram },
    { id: "sync", label: "Sync Rules", icon: SlidersHorizontal },
    { id: "alerts", label: "Alerts", icon: Bell },
    { id: "team", label: "Super Admins", icon: ShieldCheck },
    { id: "security", label: "Security & Logs", icon: Lock },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-lg font-bold tracking-tight text-fg">
          Settings
        </h1>
        <p className="mt-0.5 text-xs text-fg-muted">
          Configure your single Meta developer app, connected Instagram pages, daily targets, and private Super Admin access.
        </p>
      </div>

      {!isAdmin && (
        <div className="glow-border glow-warning flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning-border bg-warning-soft px-4 py-3 text-xs text-warning">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              You are signed in as a <strong>Viewer</strong>. Secrets, access tokens, and account setup are hidden and read-only. Sign in as an <strong>Admin</strong> to add pages and save encrypted access tokens.
            </span>
          </div>
          <button
            type="button"
            onClick={handleSwitchToAdmin}
            className="btn-secondary-dark inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            <LogOut className="h-3.5 w-3.5" />
            Switch to Admin Login
          </button>
        </div>
      )}

      {toast && (
        <div
          className={`glow-border flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs transition-colors duration-150 ${
            toast.kind === "success"
              ? "glow-success border-success-border bg-success-soft text-success"
              : "glow-danger border-danger-border bg-danger-soft text-danger"
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.kind === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs font-medium underline opacity-80 transition-opacity duration-150 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="seg-group inline-flex max-w-full flex-wrap items-center gap-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-[13px] font-medium ${
                active ? "seg-item-active" : "seg-item"
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? "text-primary-light" : ""}`} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: META APP */}
      {tab === "meta" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <form
            onSubmit={handleSaveMetaApp}
            className="card-surface lg:col-span-2 p-4 space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-fg">
                Meta Developer App (Instagram API with Instagram Login)
              </h2>
              <p className="mt-1 text-xs text-fg-muted">
                One Meta app connects all 15 city Business/Creator Instagram accounts directly via{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  graph.instagram.com
                </code>
                . No Facebook Pages or Facebook Login required.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                  Instagram App ID
                </label>
                <input
                  type="text"
                  disabled={!isAdmin}
                  value={metaAppId}
                  onChange={(e) => setMetaAppId(e.target.value)}
                  placeholder="e.g. 1098765432109876"
                  className="input-dark w-full rounded-lg px-3.5 py-2 text-[13px] disabled:opacity-50"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="block text-xs font-medium text-fg-muted">
                    Instagram App Secret (AES-256-GCM encrypted at rest)
                  </label>
                  {isAdmin && config.has_meta_app_secret && (
                    <button
                      type="button"
                      onClick={handleToggleRevealSecret}
                      className="inline-flex items-center gap-1 text-xs font-medium text-primary-light transition-colors duration-150 hover:text-primary"
                    >
                      {revealedSecret !== null ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" /> Hide
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" /> Reveal
                        </>
                      )}
                    </button>
                  )}
                </div>
                {config.has_meta_app_secret && (
                  <div className="glow-border glow-2 mb-2 rounded-lg border border-border-strong bg-surface-2 px-3 py-2 font-mono text-xs text-fg">
                    Stored:{" "}
                    {revealedSecret !== null
                      ? revealedSecret
                      : config.masked_meta_app_secret}
                  </div>
                )}
                {isAdmin && (
                  <input
                    type="password"
                    value={metaAppSecretInput}
                    onChange={(e) => setMetaAppSecretInput(e.target.value)}
                    placeholder={
                      config.has_meta_app_secret
                        ? "Enter new secret to replace stored value"
                        : "Paste your Instagram App Secret"
                    }
                    className="input-dark w-full rounded-lg px-3.5 py-2 font-mono text-[13px]"
                  />
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                  OAuth Redirect URI
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    disabled={!isAdmin}
                    value={redirectUri}
                    onChange={(e) => setRedirectUri(e.target.value)}
                    className="input-dark flex-1 rounded-lg px-3.5 py-2 font-mono text-xs disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={handleCopyRedirect}
                    className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium"
                  >
                    {copiedRedirect ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-success" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="glow-edge-t flex justify-end border-t border-border pt-4">
                <button
                  type="submit"
                  disabled={savingMeta}
                  className="btn-primary-gradient rounded-lg px-4 py-2 text-[13px] font-semibold"
                >
                  {savingMeta ? "Saving..." : "Save Meta App Settings"}
                </button>
              </div>
            )}
          </form>

          {/* Setup guide card */}
          <div className="card-surface p-4 space-y-4">
            <h3 className="text-[13px] font-semibold text-fg">
              Where to paste the Redirect URI
            </h3>
            <ol className="space-y-3 text-xs leading-relaxed text-fg-muted list-decimal pl-4">
              <li>
                Open your app in{" "}
                <strong className="text-fg">Meta App Dashboard</strong>{" "}
                (<span className="font-mono text-fg">developers.facebook.com</span>).
              </li>
              <li>
                In the left menu, go to{" "}
                <strong className="text-fg">
                  Use cases &rarr; Customise &rarr; API setup with Unified login
                </strong>{" "}
                (Meta&rsquo;s 2026 default for new apps) or{" "}
                <strong className="text-fg">
                  API setup with Instagram login
                </strong>
                .
              </li>
              <li>
                Under <strong className="text-fg">Redirect URL</strong>,
                paste the exact Redirect URI above and click <em>Save</em>.
              </li>
              <li>
                Keep only{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  instagram_basic
                </code>{" "}
                and{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  instagram_manage_insights
                </code>{" "}
                (or{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  instagram_business_basic
                </code>{" "}
                /{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  instagram_business_manage_insights
                </code>
                ), then generate your never-expiring System-User token (
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">EAA...</code>
                ) under <em>Generate access tokens</em> and paste it in the{" "}
                <strong className="text-fg">Accounts</strong> tab.
              </li>
            </ol>
          </div>
        </div>
      )}

      {/* TAB 2: ACCOUNTS */}
      {tab === "accounts" && (
        <div className="space-y-4">
          {isAdmin && (
            <AddVerifyAccountCard
              presetPage={inlineEditPage}
              onClearPreset={() => setInlineEditPage(null)}
              onSaved={loadAll}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13px] text-fg-muted">
              <strong className="font-semibold text-fg">
                {pages.filter((p) => p.is_connected).length}/{pages.length}
              </strong>{" "}
              pages connected &amp; encrypted at rest
            </div>
            {isAdmin && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCsvDrawerOpen(true)}
                  className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Cities CSV
                </button>
                <button
                  type="button"
                  onClick={() => openConnectDrawer()}
                  className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                >
                  <Plus className="h-3.5 w-3.5" />
                  OAuth Connect
                </button>
              </div>
            )}
          </div>

          <div className="card-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="px-4 py-3">Page Name / Handler</th>
                    <th className="px-4 py-3">Instagram &amp; Account ID</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Encrypted Token</th>
                    <th className="px-4 py-3">Last Sync</th>
                    <th className="px-4 py-3">Last Error</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {pages.map((p) => {
                    const daysLeft = p.token_days_left;
                    const tokenColor =
                      daysLeft === null
                        ? "text-fg-subtle"
                        : daysLeft <= 0
                          ? "text-danger font-semibold"
                          : daysLeft <= 7
                            ? "text-warning font-semibold"
                            : "text-fg";

                    return (
                      <tr
                        key={p.id}
                        className="transition-colors duration-150 hover:bg-surface-3"
                      >
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-fg">
                            {p.city_name}
                          </div>
                          <div className="text-xs text-fg-muted">
                            {p.owner_label || "Unassigned"}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          {p.username ? (
                            <div>
                              <div className="font-medium text-fg">
                                @{p.username}
                              </div>
                              <div className="font-mono text-[10.5px] text-fg-subtle">
                                {p.ig_user_id
                                  ? `ID: ${p.ig_user_id}`
                                  : p.account_type || "Professional"}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-fg-subtle">
                              Not connected
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <PageStatusChip status={p.status} />
                        </td>
                        <td className="px-4 py-2.5 text-xs tabular-nums whitespace-nowrap">
                          {p.token_expires_at ? (
                            <div className={tokenColor}>
                              <div className="inline-flex items-center gap-1">
                                <Lock className="h-3 w-3 text-success" />
                                {daysLeft !== null && daysLeft <= 0
                                  ? "Expired"
                                  : `${daysLeft}d left`}
                              </div>
                              <div className="text-[11px] font-normal text-fg-subtle">
                                AES-256 &middot; {formatDateShort(p.token_expires_at)}
                              </div>
                            </div>
                          ) : p.is_connected ? (
                            <div className="font-semibold text-success">
                              <div className="inline-flex items-center gap-1">
                                <Lock className="h-3 w-3" />
                                Never expires
                              </div>
                              <div className="text-[11px] font-normal text-fg-subtle">
                                AES-256 &middot; SUAT
                              </div>
                            </div>
                          ) : (
                            <span className="text-fg-subtle">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-xs text-fg-muted">
                          {formatRelativeTime(p.last_sync_at)}
                        </td>
                        <td className="max-w-[200px] px-4 py-2.5">
                          {p.last_error ? (
                            <span
                              title={p.last_error}
                              className="line-clamp-2 text-xs text-danger"
                            >
                              {p.last_error}
                            </span>
                          ) : (
                            <span className="text-xs text-fg-subtle">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenPermissions(p)}
                              title="Permissions check"
                              className="rounded-lg p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-primary-light"
                            >
                              <ShieldCheck className="h-4 w-4" />
                            </button>
                            {isAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setEditingPage(p)}
                                  className="btn-secondary-dark whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium"
                                >
                                  {p.is_connected ? "Edit / Token" : "Connect"}
                                </button>
                                <button
                                  type="button"
                                  disabled={!p.is_connected || busyPageAction === `test:${p.id}`}
                                  onClick={() => handleTestConnection(p)}
                                  title="Test Connection"
                                  className="btn-secondary-dark rounded-lg px-2 py-1 text-xs"
                                >
                                  {busyPageAction === `test:${p.id}` ? "..." : "Test"}
                                </button>
                                <button
                                  type="button"
                                  disabled={!p.is_connected || busyPageAction === `sync:${p.id}`}
                                  onClick={() => handleSyncNow(p)}
                                  title="Sync Now"
                                  className="rounded-lg p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-primary-light disabled:opacity-40"
                                >
                                  <RefreshCw
                                    className={`h-4 w-4 ${
                                      busyPageAction === `sync:${p.id}` ? "animate-spin" : ""
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePause(p)}
                                  title={p.status === "paused" ? "Resume" : "Pause"}
                                  className="rounded-lg p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
                                >
                                  {p.status === "paused" ? (
                                    <Play className="h-4 w-4" />
                                  ) : (
                                    <Pause className="h-4 w-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPage(p)}
                                  title="Edit page details, handle, ID, token or delete"
                                  className="rounded-lg p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
                                >
                                  <Edit3 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePage(p)}
                                  title="Remove"
                                  className="rounded-lg p-1.5 text-fg-subtle transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SYNC RULES */}
      {tab === "sync" && (() => {
        const nowParts = getPartsInTimezone(new Date(), timezone);
        const curCal = getCycleWindowForMonth(
          nowParts.year,
          nowParts.month,
          1,
          timezone
        );
        const nextM = nowParts.month === 12 ? 1 : nowParts.month + 1;
        const nextY = nowParts.month === 12 ? nowParts.year + 1 : nowParts.year;
        const nextCal = getCycleWindowForMonth(nextY, nextM, 1, timezone);

        return (
        <form onSubmit={handleSaveSyncRules} className="space-y-5">
          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b flex flex-col gap-2 border-b border-border bg-surface-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-[15px] font-bold tracking-tight text-fg">
                  Daily Window, Calendar Month &amp; Target Minimums
                </h2>
                <p className="mt-0.5 text-xs text-fg-muted">
                  24-hour day cycle starting at 12:00 AM with real Calendar Month &amp; Year alignment (auto-adjusts 28/29/30/31 days).
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-primary-border bg-primary-soft px-3 py-1 text-[11px] font-semibold text-primary-light whitespace-nowrap sm:self-center">
                {timezone === "Asia/Kolkata" ? "IST · UTC+5:30" : timezone}
              </span>
            </div>

            <div className="space-y-4 p-5">
              {/* Live 24-Hour Daily & Calendar Month Schedule Strip */}
              <div className="card-muted p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-fg-subtle">
                    Active Daily &amp; Monthly Schedule ({timezone === "Asia/Kolkata" ? "Indian Standard Time · IST" : timezone})
                  </div>
                  <span className="text-[11px] font-medium tabular-nums text-fg-muted">
                    Calendar Year {nowParts.year} &middot; Next:{" "}
                    <strong className="font-semibold text-fg">
                      {nextCal.label}
                    </strong>{" "}
                    ({nextCal.totalDays}d)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  <div className="glow-border glow-1 rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                      Day Starts
                    </div>
                    <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                      12:00 AM
                    </div>
                    <div className="text-[10.5px] text-fg-muted">Midnight</div>
                  </div>
                  <div className="glow-border glow-2 rounded-lg border border-primary-border bg-primary-soft px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-primary-light">
                      Posting Cutoff
                    </div>
                    <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                      {formatHourLabel12h(dailyCutoffHour)}
                    </div>
                    <div className="text-[10.5px] text-primary-light">
                      {defaultStoryMin} {defaultStoryMin === 1 ? "story" : "stories"} + {defaultReelMin}{" "}
                      {defaultReelMin === 1 ? "reel" : "reels"} due
                    </div>
                  </div>
                  <div className="glow-border glow-1 rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                      Concluded &amp; Locked
                    </div>
                    <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                      {graceHours === 0
                        ? formatHourLabel12h(dailyCutoffHour)
                        : `${formatHourLabel12h((dailyCutoffHour + graceHours) % 24 || 24)}`}
                    </div>
                    <div className="text-[10.5px] text-fg-muted">
                      {graceHours === 0
                        ? "Immediate at cutoff"
                        : `+${graceHours}h grace buffer`}
                    </div>
                  </div>
                  <div className="glow-border glow-success rounded-lg border border-success-border bg-success-soft px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-success">
                      Manager Check
                    </div>
                    <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                      {formatHourLabel12h(managerReviewTime)}
                    </div>
                    <div className="text-[10.5px] text-success">
                      Final scorecard ready
                    </div>
                  </div>
                  <div className="glow-border glow-1 col-span-2 rounded-lg border border-border bg-surface px-3 py-2 sm:col-span-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                      Calendar Month
                    </div>
                    <div className="mt-0.5 text-xs font-bold tabular-nums text-fg">
                      {curCal.label}
                    </div>
                    <div className="text-[10.5px] tabular-nums text-fg-muted">
                      {curCal.startDateKey.slice(5)} &rarr; {curCal.endDateKey.slice(5)} ({curCal.totalDays}d)
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 1: Timezone, Cutoff, Manager Check, Grace Buffer */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Timezone (24h Day Basis)
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs disabled:opacity-50"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Daily Posting Cutoff (Deadline)
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={dailyCutoffHour}
                    onChange={(e) => setDailyCutoffHour(Number(e.target.value))}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs disabled:opacity-50"
                  >
                    {CUTOFF_HOUR_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Manager Review Time
                  </label>
                  <select
                    disabled={!isAdmin}
                    value={managerReviewTime}
                    onChange={(e) => setManagerReviewTime(e.target.value)}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs disabled:opacity-50"
                  >
                    {MANAGER_REVIEW_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Grace Buffer After Cutoff (hrs)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={12}
                    disabled={!isAdmin}
                    value={graceHours}
                    onChange={(e) => setGraceHours(Number(e.target.value))}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Row 2: Calendar Month Alignment, Sync Frequency, Story Min, Reel Min */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Monthly Cycle (Calendar)
                  </label>
                  <div className="flex w-full items-center justify-between rounded-lg border border-border-strong bg-surface-2 px-3 py-2 text-xs font-medium text-fg">
                    <span>Calendar Month (1st &rarr; End)</span>
                    <span className="rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary-light">
                      {curCal.totalDays}d
                    </span>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Sync Frequency (minutes)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={1440}
                    disabled={!isAdmin}
                    value={syncFrequency}
                    onChange={(e) => setSyncFrequency(Number(e.target.value))}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs tabular-nums disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Global Daily Story Minimum
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!isAdmin}
                    value={defaultStoryMin}
                    onChange={(e) => setDefaultStoryMin(Number(e.target.value))}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs tabular-nums disabled:opacity-50"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-fg">
                    Global Daily Reel Minimum
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!isAdmin}
                    value={defaultReelMin}
                    onChange={(e) => setDefaultReelMin(Number(e.target.value))}
                    className="input-dark w-full rounded-lg px-3 py-2 text-xs tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="card-surface overflow-hidden">
            <div className="glow-edge-b border-b border-border bg-surface-2 px-5 py-3.5">
              <h3 className="text-[13px] font-bold text-fg">
                Per-Page Overrides &amp; Optional Monthly Views Targets
              </h3>
              <p className="mt-0.5 text-xs text-fg-muted">
                Leave minimums blank to use global defaults ({defaultStoryMin}{" "}
                {defaultStoryMin === 1 ? "story" : "stories"}, {defaultReelMin}{" "}
                {defaultReelMin === 1 ? "reel" : "reels"}). Leave Monthly Views Target blank to hide target UI for that page.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
                    <th className="px-5 py-3">City Page</th>
                    <th className="px-4 py-3">Story Min Override</th>
                    <th className="px-4 py-3">Reel Min Override</th>
                    <th className="px-4 py-3">Monthly Views Target (optional)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  {pages.map((p) => {
                    const ov = overrides[p.id] || {
                      story_min: "",
                      reel_min: "",
                      monthly_views_target: "",
                    };
                    return (
                      <tr
                        key={p.id}
                        className="transition-colors duration-150 hover:bg-surface-3"
                      >
                        <td className="px-5 py-3 font-medium text-fg">
                          {p.city_name}
                          {p.username && (
                            <span className="ml-2 text-xs font-normal text-fg-subtle">
                              @{p.username}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            min={0}
                            disabled={!isAdmin}
                            placeholder={`Default (${defaultStoryMin})`}
                            value={ov.story_min}
                            onChange={(e) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [p.id]: { ...ov, story_min: e.target.value },
                              }))
                            }
                            className="input-dark w-36 rounded-lg px-2.5 py-1.5 text-xs tabular-nums disabled:opacity-50"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            min={0}
                            disabled={!isAdmin}
                            placeholder={`Default (${defaultReelMin})`}
                            value={ov.reel_min}
                            onChange={(e) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [p.id]: { ...ov, reel_min: e.target.value },
                              }))
                            }
                            className="input-dark w-36 rounded-lg px-2.5 py-1.5 text-xs tabular-nums disabled:opacity-50"
                          />
                        </td>
                        <td className="px-4 py-2.5">
                          <input
                            type="number"
                            min={0}
                            step={10000}
                            disabled={!isAdmin}
                            placeholder="None"
                            value={ov.monthly_views_target}
                            onChange={(e) =>
                              setOverrides((prev) => ({
                                ...prev,
                                [p.id]: {
                                  ...ov,
                                  monthly_views_target: e.target.value,
                                },
                              }))
                            }
                            className="input-dark w-44 rounded-lg px-2.5 py-1.5 text-xs tabular-nums disabled:opacity-50"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {isAdmin && (
              <div className="glow-edge-t flex justify-end border-t border-border bg-surface-2 px-5 py-3.5">
                <button
                  type="submit"
                  disabled={savingSyncRules}
                  className="btn-primary-gradient rounded-lg px-4 py-2 text-xs font-semibold"
                >
                  {savingSyncRules ? "Saving..." : "Save Sync Rules"}
                </button>
              </div>
            )}
          </div>
        </form>
        );
      })()}

      {/* TAB 4: ALERTS */}
      {tab === "alerts" && (() => {
        const alertItems: Array<{
          key: keyof AlertRules;
          title: string;
          desc: string;
          severity: "Compliance" | "Warning" | "Critical" | "Sync Ops";
          severityStyle: string;
          iconBg: string;
          schedule: string;
          icon: typeof Target;
        }> = [
          {
            key: "missed_day",
            title: "Missed daily minimum",
            desc: `Raise an alert when a locked day closes short of the daily target (${defaultStoryMin} stories + ${defaultReelMin} ${defaultReelMin === 1 ? "reel" : "reels"}). Incomplete sync days never penalize teams or trigger this.`,
            severity: "Compliance",
            severityStyle:
              "border-warning-border bg-warning-soft text-warning glow-chip-warning",
            iconBg: "border-warning-border bg-warning-soft text-warning",
            schedule: `Evaluated after ${formatHourLabel12h(dailyCutoffHour)} ${timezone === "Asia/Kolkata" ? "IST" : ""} cutoff`,
            icon: Target,
          },
          {
            key: "token_expiring",
            title: "Token expiring soon",
            desc: "Raise a warning when a classic Instagram Login (IGAA…) token has fewer than 7 days remaining. Unified Login (EAA… SUAT) tokens never expire.",
            severity: "Warning",
            severityStyle:
              "border-warning-border bg-warning-soft text-warning glow-chip-warning",
            iconBg: "border-warning-border bg-warning-soft text-warning",
            schedule: "Daily token health check · < 7 days left",
            icon: Clock,
          },
          {
            key: "token_failed",
            title: "Token refresh failed / expired",
            desc: "Raise a critical alert immediately when a daily token refresh fails or Meta rejects a connected page's token with an auth error.",
            severity: "Critical",
            severityStyle:
              "border-danger-border bg-danger-soft text-danger glow-chip-danger",
            iconBg: "border-danger-border bg-danger-soft text-danger",
            schedule: "Immediate on OAuth / token error",
            icon: KeyRound,
          },
          {
            key: "sync_failed",
            title: "Hourly sync failed",
            desc: "Raise an alert when a scheduled sync job fails to pull live stories, newly posted reels, or reel insights for a connected account.",
            severity: "Sync Ops",
            severityStyle:
              "border-info-border bg-info-soft text-info glow-chip-incomplete",
            iconBg: "border-info-border bg-info-soft text-info",
            schedule: `Checked every ${syncFrequency} min sync cycle`,
            icon: ShieldAlert,
          },
        ];

        const activeCount = alertItems.filter((i) => alertRules[i.key]).length;
        const totalOpenAlerts =
          openAlertCounts.missed_day +
          openAlertCounts.token_expiring +
          openAlertCounts.token_failed +
          openAlertCounts.sync_failed;
        const hasUnsavedAlerts = (
          ["missed_day", "token_expiring", "token_failed", "sync_failed"] as const
        ).some((k) => alertRules[k] !== savedAlertRules[k]);

        return (
          <div className="card-surface overflow-hidden">
            {/* Header Bar */}
            <div className="glow-edge-b flex flex-col gap-3 border-b border-border bg-surface-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary">
                  <Bell className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-[15px] font-bold tracking-tight text-fg">
                    Operational Alert Rules
                  </h2>
                  <p className="mt-0.5 text-xs text-fg-muted">
                    Control which daily compliance, token health, and sync events create alerts in your Alerts inbox.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                    activeCount > 0
                      ? "border-success-border bg-success-soft text-success glow-chip-success"
                      : "border-warning-border bg-warning-soft text-warning glow-chip-warning"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeCount > 0 ? "bg-success" : "bg-warning"
                    }`}
                  />
                  {activeCount} / {alertItems.length} Rules Active
                </span>
                <Link
                  href="/alerts"
                  className="btn-secondary-dark inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
                >
                  Open Alerts Inbox
                  {totalOpenAlerts > 0 && (
                    <span className="rounded-full border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-danger glow-chip-danger">
                      {totalOpenAlerts}
                    </span>
                  )}
                  <ArrowUpRight className="h-3.5 w-3.5 text-fg-subtle" />
                </Link>
              </div>
            </div>

            {/* Body */}
            <div className="space-y-4 p-5">
              {/* Live Monitoring Overview Strip */}
              <div className="card-muted p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-fg-subtle">
                    Alert Monitoring Overview &middot; {pages.length} Connected Pages
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setAlertRules({
                            missed_day: true,
                            token_expiring: true,
                            token_failed: true,
                            sync_failed: true,
                          })
                        }
                        disabled={activeCount === alertItems.length}
                        className="btn-secondary-dark rounded-md px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Enable All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setAlertRules({
                            missed_day: false,
                            token_expiring: false,
                            token_failed: false,
                            sync_failed: false,
                          })
                        }
                        disabled={activeCount === 0}
                        className="btn-secondary-dark rounded-md px-2.5 py-1 text-[11px] font-semibold"
                      >
                        Pause All
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="glow-border glow-1 rounded-lg border border-border bg-surface px-3.5 py-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                      Active Monitoring Rules
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1.5">
                      <span className="text-sm font-bold tabular-nums text-fg">
                        {activeCount} of {alertItems.length}
                      </span>
                      <span className="text-[11px] text-fg-muted">
                        enabled
                      </span>
                    </div>
                  </div>

                  <div className="glow-border glow-1 rounded-lg border border-border bg-surface px-3.5 py-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-fg-subtle">
                      Currently Unresolved
                    </div>
                    <div className="mt-0.5 flex items-baseline gap-1.5">
                      <span
                        className={`text-sm font-bold tabular-nums ${
                          totalOpenAlerts > 0 ? "text-danger" : "text-success"
                        }`}
                      >
                        {totalOpenAlerts} open
                      </span>
                      <span className="text-[11px] text-fg-muted">
                        in Alerts inbox
                      </span>
                    </div>
                  </div>

                  <div className="glow-border glow-1 rounded-lg border border-primary-border bg-primary-soft px-3.5 py-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-primary-light">
                      Evaluation Cadence
                    </div>
                    <div className="mt-0.5 text-sm font-bold tabular-nums text-fg">
                      Every {syncFrequency}m &middot; {formatHourLabel12h(dailyCutoffHour)} Cutoff
                    </div>
                  </div>
                </div>
              </div>

              {/* 2x2 Grid of Toggle Rule Cards */}
              <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
                {alertItems.map((item) => {
                  const Icon = item.icon;
                  const enabled = alertRules[item.key];
                  const openCount = openAlertCounts[item.key];

                  return (
                    <div
                      key={item.key}
                      onClick={() => {
                        if (!isAdmin) return;
                        setAlertRules((prev) => ({
                          ...prev,
                          [item.key]: !prev[item.key],
                        }));
                      }}
                      className={`group glow-border glow-hover flex flex-col justify-between rounded-xl border p-4 transition-all duration-150 ${
                        isAdmin ? "cursor-pointer" : ""
                      } ${
                        enabled
                          ? "glow-2 border-border-strong bg-surface hover:border-primary-border"
                          : "glow-1 border-border bg-surface-2 opacity-80 hover:border-border-strong"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3.5">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
                              enabled
                                ? item.iconBg
                                : "border-border bg-surface-3 text-fg-subtle"
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[13.5px] font-semibold text-fg">
                                {item.title}
                              </h3>
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                  enabled
                                    ? item.severityStyle
                                    : "border-border bg-surface-3 text-fg-muted"
                                }`}
                              >
                                {item.severity}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">
                              {item.desc}
                            </p>
                          </div>
                        </div>

                        {/* Custom Accessible Pill Toggle Switch */}
                        <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={enabled}
                            aria-label={`Toggle ${item.title}`}
                            disabled={!isAdmin}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!isAdmin) return;
                              setAlertRules((prev) => ({
                                ...prev,
                                [item.key]: !prev[item.key],
                              }));
                            }}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-ring disabled:cursor-not-allowed disabled:opacity-60 ${
                              enabled
                                ? "glow-border glow-3 border-primary bg-primary"
                                : "border-border-strong bg-surface-3"
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-on-accent shadow-xs transition-transform duration-150 ${
                                enabled ? "translate-x-5.5" : "translate-x-1"
                              }`}
                            />
                          </button>
                          <span
                            className={`text-[10px] font-semibold uppercase tracking-wider ${
                              enabled ? "text-primary-light" : "text-fg-subtle"
                            }`}
                          >
                            {enabled ? "Active" : "Paused"}
                          </span>
                        </div>
                      </div>

                      {/* Card Footer Metadata */}
                      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 text-fg-muted">
                          <Clock className="h-3 w-3 text-fg-subtle" />
                          {item.schedule}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                            openCount > 0
                              ? "border-danger-border bg-danger-soft text-danger glow-chip-danger"
                              : "border-border bg-surface-2 text-fg-muted"
                          }`}
                        >
                          {openCount} open
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer Action Bar */}
            <div className="glow-edge-t flex flex-col gap-3 border-t border-border bg-surface-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-xs">
                {hasUnsavedAlerts ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-warning" />
                    <span className="font-medium text-warning">
                      Unsaved changes — save to update alert triggers across scheduled jobs.
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-success" />
                    <span className="text-fg-muted">
                      Alert rules are active and synced with hourly sync, day-close, and token refresh jobs.
                    </span>
                  </>
                )}
              </div>

              {isAdmin && (
                <div className="flex items-center gap-2 self-end sm:self-center">
                  {hasUnsavedAlerts && (
                    <button
                      type="button"
                      onClick={() => setAlertRules({ ...savedAlertRules })}
                      className="btn-secondary-dark rounded-lg px-3.5 py-2 text-xs font-semibold"
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingAlerts}
                    onClick={handleSaveAlerts}
                    className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {savingAlerts ? "Saving..." : "Save Alert Preferences"}
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* TAB 5: SUPER ADMINS (PRIVATE ACCESS ALLOWLIST) */}
      {tab === "team" && (() => {
        const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        const parsedTokens = Array.from(
          new Set(
            inviteEmail
              .split(/[\s,;]+/)
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean)
          )
        );
        const validEmails = parsedTokens.filter((t) => emailRe.test(t));
        const invalidEmails = parsedTokens.filter((t) => !emailRe.test(t));
        const isMultiEmail = parsedTokens.length > 1;
        const activeAdminsCount = profiles.filter((p) => p.status === "active").length;
        const pendingAdminsCount = profiles.filter((p) => p.status !== "active").length;

        const getInitials = (name: string, email: string) => {
          const src = (name || email).trim();
          const parts = src.split(/[\s._-]+/).filter(Boolean);
          if (parts.length >= 2) {
            return (parts[0][0] + parts[1][0]).toUpperCase();
          }
          return src.slice(0, 2).toUpperCase();
        };

        return (
          <div className="space-y-5">
            {/* Card 1: Grant Super Admin Access */}
            {isAdmin && (
              <form
                onSubmit={handleGrantSuperAdmin}
                className="card-surface overflow-hidden"
              >
                <div className="glow-edge-b flex flex-col gap-3 border-b border-border bg-surface-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-border bg-primary-soft text-primary">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-[15px] font-bold tracking-tight text-fg">
                        Grant Super Admin Access
                      </h2>
                      <p className="mt-0.5 text-xs text-fg-muted">
                        Private internal workspace — add one or multiple email IDs to grant full Super Admin access. Viewer accounts are disabled.
                      </p>
                    </div>
                  </div>

                  <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-success-border bg-success-soft px-3 py-1 text-[11px] font-semibold text-success whitespace-nowrap sm:self-center glow-chip-success">
                    <Lock className="h-3 w-3 text-success" />
                    Private &middot; Super Admins Only
                  </span>
                </div>

                <div className="p-5 space-y-3.5">
                  <div className="card-muted p-4 space-y-3">
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                      <div className="lg:col-span-7">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label
                            htmlFor="super-admin-emails"
                            className="text-xs font-semibold text-fg"
                          >
                            Authorized Email Address(es)
                          </label>
                          <span className="text-[10.5px] font-medium text-fg-subtle">
                            1 email or comma-separated list
                          </span>
                        </div>
                        <div className="relative">
                          <Mail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                          <input
                            id="super-admin-emails"
                            type="text"
                            required
                            autoComplete="off"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder="e.g. harsh@company.com, partner@company.com"
                            className="input-dark w-full rounded-lg py-2 pl-9 pr-3 text-xs"
                          />
                        </div>
                      </div>

                      <div className="lg:col-span-5">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label
                            htmlFor="super-admin-name"
                            className="text-xs font-semibold text-fg"
                          >
                            Name / Label
                          </label>
                          <span className="text-[10.5px] text-fg-subtle">
                            {isMultiEmail ? "Auto-derived per email" : "Optional"}
                          </span>
                        </div>
                        <div className="relative">
                          <UserPlus className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
                          <input
                            id="super-admin-name"
                            type="text"
                            disabled={isMultiEmail}
                            autoComplete="off"
                            value={isMultiEmail ? "" : inviteName}
                            onChange={(e) => setInviteName(e.target.value)}
                            placeholder={
                              isMultiEmail
                                ? "Auto-filled from each email ID"
                                : "e.g. Harsh Parmar"
                            }
                            className="input-dark w-full rounded-lg py-2 pl-9 pr-3 text-xs disabled:opacity-50"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Live parsed email preview pills */}
                    {parsedTokens.length > 0 && (
                      <div className="glow-border glow-1 flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-fg-subtle mr-1">
                          Ready to authorize:
                        </span>
                        {validEmails.map((em) => (
                          <span
                            key={em}
                            className="inline-flex items-center gap-1 rounded-full border border-primary-border bg-primary-soft px-2.5 py-0.5 text-[11px] font-medium text-primary-light"
                          >
                            <Check className="h-3 w-3 text-primary-light" />
                            {em}
                          </span>
                        ))}
                        {invalidEmails.map((bad) => (
                          <span
                            key={bad}
                            className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-soft px-2.5 py-0.5 text-[11px] font-medium text-danger glow-chip-danger"
                          >
                            <XCircle className="h-3 w-3 text-danger" />
                            {bad}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer bar */}
                <div className="glow-edge-t flex flex-col gap-3 border-t border-border bg-surface-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                    <span className="inline-flex items-center gap-1 rounded-md border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary-light glow-chip-success">
                      <ShieldCheck className="h-3 w-3 text-primary-light" />
                      Role: Super Admin
                    </span>
                    <span className="text-fg-muted">
                      Full private access to Meta tokens, pages &amp; rules &middot; Unlisted emails are blocked
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={inviting || validEmails.length === 0 || invalidEmails.length > 0}
                    className="btn-primary-gradient inline-flex shrink-0 items-center justify-center gap-1.5 self-end rounded-lg px-4 py-2 text-xs font-semibold sm:self-center"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {inviting
                      ? "Granting Access..."
                      : validEmails.length > 1
                        ? `Grant Super Admin (${validEmails.length} Emails)`
                        : "Grant Super Admin Access"}
                  </button>
                </div>
              </form>
            )}

            {/* Card 2: Authorized Super Admins Directory */}
            <div className="card-surface overflow-hidden">
              <div className="glow-edge-b flex flex-col gap-2.5 border-b border-border bg-surface-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13.5px] font-bold text-fg">
                      Authorized Super Admins
                    </h3>
                    <span className="inline-flex items-center rounded-full border border-border-strong bg-surface-3 px-2 py-0.5 text-[11px] font-bold tabular-nums text-fg">
                      {profiles.length}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-fg-muted">
                    Only these email addresses can sign in and access PageTracker. Revoking removes access immediately.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-success glow-chip-success">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    {activeAdminsCount} Active
                  </span>
                  {pendingAdminsCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-warning-border bg-warning-soft px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-warning glow-chip-warning">
                      <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                      {pendingAdminsCount} Pre-Authorized
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-border bg-surface-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                      <th className="px-5 py-3">Super Admin</th>
                      <th className="px-4 py-3">Authorized Email</th>
                      <th className="px-4 py-3">Access Level</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-surface">
                    {profiles.map((prof) => {
                      const isSelf = prof.id === currentUserId;
                      return (
                        <tr
                          key={prof.id}
                          className="transition-colors duration-150 hover:bg-surface-3"
                        >
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-3">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-primary-border bg-primary-soft text-[11px] font-bold text-primary-light">
                                {getInitials(prof.name, prof.email)}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="truncate font-semibold text-fg">
                                    {prof.name}
                                  </span>
                                  {isSelf && (
                                    <span className="inline-flex items-center rounded-full border border-primary-border bg-primary-soft px-2 py-0.5 text-[10px] font-semibold text-primary-light">
                                      You
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-fg-subtle">
                                  Added {formatDateShort(prof.created_at)}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="px-4 py-3.5">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="font-mono text-xs text-fg-muted">
                                {prof.email}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyAdminEmail(prof.email)}
                                title="Copy email"
                                className="rounded p-1 text-fg-subtle transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
                              >
                                {copiedAdminEmail === prof.email ? (
                                  <Check className="h-3.5 w-3.5 text-success" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </td>

                          <td className="px-4 py-3.5">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-border bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary-light glow-chip-success">
                              <ShieldCheck className="h-3 w-3 text-primary-light" />
                              Super Admin
                            </span>
                          </td>

                          <td className="px-4 py-3.5">
                            {prof.status === "active" ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-success glow-chip-success">
                                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                                Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning-border bg-warning-soft px-2.5 py-0.5 text-[11px] font-semibold text-warning glow-chip-warning">
                                <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                                Pre-Authorized
                              </span>
                            )}
                          </td>

                          <td className="px-5 py-3.5 text-right">
                            {isSelf ? (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg-muted">
                                <Lock className="h-3 w-3 text-fg-subtle" />
                                Current Session
                              </span>
                            ) : isAdmin ? (
                              <button
                                type="button"
                                onClick={() => handleRevokeSuperAdmin(prof)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1.5 text-[11.5px] font-semibold text-danger transition-colors duration-150 hover:bg-danger hover:text-on-accent"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Revoke
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 6: SECURITY & LOGS */}
      {tab === "security" && <SecurityLogsPanel />}

      {/* SIDE PANEL: ADD / CONNECT ACCOUNT (2 paths: OAuth & Manual Token) */}
      <ModalDrawer
        open={connectDrawerOpen}
        onClose={() => setConnectDrawerOpen(false)}
        title={
          targetPageId ? `Connect ${accCityName}` : "Add Instagram City Account"
        }
        subtitle="Supports Meta 2026 Unified Login (EAA... SUAT) & classic Instagram Login (IGAA...) — Business/Creator accounts"
      >
        <div className="space-y-5">
          {/* City & Owner fields */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">
                City Name
              </label>
              <input
                type="text"
                required
                value={accCityName}
                onChange={(e) => setAccCityName(e.target.value)}
                placeholder="e.g. Austin"
                className="input-dark w-full rounded-lg px-3 py-2 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">
                City Owner / Lead
              </label>
              <input
                type="text"
                value={accOwnerLabel}
                onChange={(e) => setAccOwnerLabel(e.target.value)}
                placeholder="e.g. Maya Chen"
                className="input-dark w-full rounded-lg px-3 py-2 text-[13px]"
              />
            </div>
          </div>

          {/* Two connection path tabs */}
          <div className="seg-group grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => {
                setConnectMode("oauth");
                setConnectFeedback(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold ${
                connectMode === "oauth" ? "seg-item-active" : "seg-item"
              }`}
            >
              Connect with Instagram
            </button>
            <button
              type="button"
              onClick={() => {
                setConnectMode("manual");
                setConnectFeedback(null);
              }}
              className={`rounded-lg py-2 text-xs font-semibold ${
                connectMode === "manual" ? "seg-item-active" : "seg-item"
              }`}
            >
              Paste token manually
            </button>
          </div>

          {connectFeedback && (
            <div
              className={`glow-border flex items-start gap-2 rounded-lg border px-3.5 py-3 text-xs ${
                connectFeedback.kind === "success"
                  ? "glow-success border-success-border bg-success-soft text-success"
                  : "glow-danger border-danger-border bg-danger-soft text-danger"
              }`}
            >
              {connectFeedback.kind === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{connectFeedback.text}</span>
            </div>
          )}

          {connectMode === "oauth" ? (
            <div className="glow-border glow-1 space-y-4 rounded-lg border border-border bg-surface p-4">
              <div className="text-xs leading-relaxed text-fg-muted">
                Redirects to{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">
                  instagram.com/oauth/authorize
                </code>{" "}
                requesting only{" "}
                <strong className="text-fg">
                  instagram_business_basic
                </strong>{" "}
                and{" "}
                <strong className="text-fg">
                  instagram_business_manage_insights
                </strong>
                . Exchanges the code for a 60-day token, verifies{" "}
                <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-fg">/me</code>, and
                rejects non-Business/Creator accounts automatically.
              </div>
              <button
                type="button"
                disabled={connecting || !accCityName.trim()}
                onClick={handleStartOAuth}
                className="btn-primary-gradient flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-semibold"
              >
                <Instagram className="h-4 w-4" />
                {connecting
                  ? "Redirecting to Instagram..."
                  : "Connect with Instagram"}
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleManualTokenSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">
                  Instagram / Unified Login Access Token
                </label>
                <textarea
                  rows={4}
                  required
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  placeholder="EAA... (Unified Login System-User token — never expires) or IGAA... (Instagram Login token)"
                  className="input-dark w-full rounded-lg p-3 font-mono text-xs"
                />
                <p className="mt-1 text-[11px] text-fg-muted">
                  Auto-detects Unified Login (<code className="rounded border border-border bg-surface px-1 font-mono text-fg">EAA...</code>, never expires) or Instagram Login (<code className="rounded border border-border bg-surface px-1 font-mono text-fg">IGAA...</code>). Required scopes:{" "}
                  <strong className="text-fg">instagram_basic</strong> &amp;{" "}
                  <strong className="text-fg">instagram_manage_insights</strong>.
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs text-fg-muted">
                <input
                  type="checkbox"
                  checked={exchangeLong}
                  onChange={(e) => setExchangeLong(e.target.checked)}
                  className="h-4 w-4 cursor-pointer rounded border-border-strong accent-primary"
                />
                Exchange for 60-day long-lived token if short-lived
              </label>

              <button
                type="submit"
                disabled={connecting || !manualToken.trim()}
                className="btn-primary-gradient w-full rounded-lg px-4 py-2.5 text-[13px] font-semibold"
              >
                {connecting
                  ? "Validating via /me..."
                  : "Validate & Save Encrypted Token"}
              </button>
            </form>
          )}
        </div>
      </ModalDrawer>

      {/* SIDE PANEL: ALL-IN-ONE EDIT PAGE (Name, Handler, Handle, IG ID, Token Rotation & Delete) */}
      <EditPageDrawer
        page={editingPage}
        onClose={() => setEditingPage(null)}
        onSaved={async (msg) => {
          showToast("success", msg);
          await loadAll();
        }}
        onDeleted={async (msg) => {
          showToast("success", msg);
          await loadAll();
        }}
      />

      {/* SIDE PANEL: CSV BULK IMPORT */}
      <ModalDrawer
        open={csvDrawerOpen}
        onClose={() => setCsvDrawerOpen(false)}
        title="Bulk Import Cities (CSV)"
        subtitle="One city per line: city_name or city_name,owner_label"
      >
        <form onSubmit={handleImportCsv} className="space-y-4">
          <textarea
            rows={10}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="input-dark w-full rounded-lg p-3 font-mono text-xs"
          />
          <p className="text-xs text-fg-muted">
            New cities are added in <strong className="text-fg">Paused</strong> status until their Instagram Login tokens are connected. Existing city names are updated safely without duplicating.
          </p>
          <button
            type="submit"
            disabled={importingCsv}
            className="btn-primary-gradient w-full rounded-lg px-4 py-2.5 text-[13px] font-semibold"
          >
            {importingCsv ? "Importing..." : "Import Cities"}
          </button>
        </form>
      </ModalDrawer>

      {/* SIDE PANEL: PERMISSIONS CHECK */}
      <ModalDrawer
        open={Boolean(permDrawerPage)}
        onClose={() => setPermDrawerPage(null)}
        title={`Permissions Check — ${permDrawerPage?.city_name || ""}`}
        subtitle={
          permDrawerPage?.username
            ? `@${permDrawerPage.username}`
            : "Unconnected account"
        }
      >
        {checkingPerms ? (
          <div className="py-10 text-center text-[13px] text-fg-muted">
            Verifying Instagram Login scopes &amp; endpoints...
          </div>
        ) : permReport ? (
          <div className="space-y-4">
            <div
              className={`glow-border rounded-lg border px-4 py-3 text-xs font-medium ${
                permReport.overallOk
                  ? "glow-success border-success-border bg-success-soft text-success"
                  : "glow-danger border-danger-border bg-danger-soft text-danger"
              }`}
            >
              {permReport.overallOk
                ? "All required Instagram Login permissions are active."
                : "One or more required permissions or endpoints need attention."}
            </div>

            <div className="space-y-3">
              {permReport.checks.map((chk) => (
                <div
                  key={chk.key}
                  className={`glow-border rounded-lg border border-border bg-surface p-4 ${
                    chk.ok ? "glow-success" : "glow-danger"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {chk.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-fg">
                        {chk.label}
                      </div>
                      <div className="mt-0.5 text-xs text-fg-muted">
                        {chk.detail}
                      </div>
                      {chk.fixHint && (
                        <div className="glow-border glow-warning mt-2 rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1.5 text-[11px] text-warning">
                          <strong>Fix:</strong> {chk.fixHint}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </ModalDrawer>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}
