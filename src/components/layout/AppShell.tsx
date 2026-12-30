"use client";

import {
  Bell,
  CalendarCheck,
  CalendarRange,
  Film,
  GitCompareArrows,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  TrendingUp,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  PageTopBarProvider,
  useHasPageTopBar,
} from "@/components/layout/PageTopBar";
import { BrandMark } from "@/components/ui/BrandMark";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { neonAuthClient } from "@/lib/auth/client";
import {
  fetchJsonCached,
  invalidateClientCache,
} from "@/lib/cache/client-cache";
import type { SessionUser } from "@/lib/db/types";

function getPrefetchApiUrl(href: string): string | null {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  switch (href) {
    case "/":
      return "/api/overview";
    case "/daily-tracker":
      return "/api/daily-tracker";
    case "/pages":
      return "/api/pages";
    case "/monthly-views":
      return `/api/monthly-views?year=${y}&month=${m}`;
    case "/compare":
      return `/api/compare?range=month&year=${y}&month=${m}`;
    case "/history":
      return `/api/history?year=${y}&month=${m}`;
    case "/reels":
      return `/api/reels?year=${y}&month=${m}`;
    case "/alerts":
      return "/api/alerts?status=open";
    default:
      return null;
  }
}

function getFallbackRouteTitle(pathname: string): string {
  if (pathname === "/") return "Overview";
  if (pathname.startsWith("/daily-tracker")) return "Daily Task Tracker";
  if (pathname.startsWith("/pages/")) return "Weekly Report";
  if (pathname.startsWith("/pages")) return "Weekly Tracking";
  if (pathname.startsWith("/monthly-views")) return "Monthly Views & Growth";
  if (pathname.startsWith("/compare")) return "Page Comparison";
  if (pathname.startsWith("/history/report/")) return "Page Report";
  if (pathname.startsWith("/history")) return "History";
  if (pathname.startsWith("/reels")) return "Reel Analytics";
  if (pathname.startsWith("/alerts")) return "Alerts Inbox";
  if (pathname.startsWith("/settings")) return "Settings";
  return "ClubX Tracker";
}

function DefaultTopBarFallback({ pathname }: { pathname: string }) {
  const hasCustom = useHasPageTopBar();
  if (hasCustom) return null;
  return (
    <div className="mx-auto flex w-full max-w-[1360px] items-center justify-between px-4 py-2.5 sm:px-6 lg:min-h-[63px] lg:px-7 lg:py-0">
      <h1 className="font-display text-[16px] font-semibold leading-tight tracking-tight text-fg sm:text-[17px]">
        {getFallbackRouteTitle(pathname)}
      </h1>
    </div>
  );
}

const NAV_GROUPS = [
  {
    title: "Operations",
    items: [
      { href: "/", label: "Overview", icon: LayoutDashboard },
      { href: "/daily-tracker", label: "Daily Tracker", icon: CalendarCheck },
      { href: "/pages", label: "Weekly Tracking", icon: CalendarRange },
    ],
  },
  {
    title: "Analytics",
    items: [
      { href: "/monthly-views", label: "Monthly Views", icon: TrendingUp },
      { href: "/compare", label: "Compare Pages", icon: GitCompareArrows },
      { href: "/history", label: "History", icon: History },
      { href: "/reels", label: "Reel Analytics", icon: Film },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/alerts", label: "Alerts", icon: Bell },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
] as const;

export function AppShell({
  user,
  activeAlertsCount,
  demoMode,
  timezone,
  children,
}: {
  user: SessionUser;
  activeAlertsCount: number;
  demoMode: boolean;
  timezone: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [topBarEl, setTopBarEl] = useState<HTMLDivElement | null>(null);
  const warmedRef = useRef(false);

  // Gently warm core tab API caches sequentially after mount (never blasting concurrent
  // cold Postgres queries!) so switching between Daily, Weekly, Overview & Compare is instant.
  useEffect(() => {
    if (warmedRef.current) return;
    warmedRef.current = true;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const now = new Date();
      const y = now.getFullYear();
      const m = now.getMonth() + 1;
      const warmUrls = [
        "/api/daily-tracker",
        "/api/pages",
        "/api/overview",
        `/api/compare?range=month&year=${y}&month=${m}`,
      ];
      for (const url of warmUrls) {
        if (cancelled) break;
        try {
          await fetchJsonCached(url, { staleMs: 45_000 });
        } catch {
          // Non-fatal background warm-up
        }
      }
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    invalidateClientCache();
    try {
      if (user.authMode === "neon") {
        await neonAuthClient.signOut();
      }
      await fetch("/api/auth/demo-login", { method: "DELETE" });
    } finally {
      router.push("/login");
      router.refresh();
    }
  };

  const handlePrefetchTab = (href: string) => {
    const apiUrl = getPrefetchApiUrl(href);
    if (apiUrl) {
      void fetchJsonCached(apiUrl, { staleMs: 30_000 }).catch(() => undefined);
    }
  };

  const sidebarContent = (
    <div className="glow-edge-r flex h-full flex-col border-r border-border bg-sidebar">
      {/* Brand Header */}
      <div className="glow-edge-b flex h-[64px] items-center justify-between border-b border-border px-4">
        <Link href="/" className="flex items-center gap-3">
          <BrandMark className="h-9 w-9 shrink-0" size={36} />
          <div className="leading-tight">
            <div className="font-display text-[16px] font-semibold tracking-tight text-fg">
              ClubX Tracker
            </div>
            <div className="mt-0.5 text-[11.5px] font-medium text-fg-muted">
              {demoMode ? "15-City Demo Ops" : "Instagram Launch Ops"}
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Grouped Compact Navigation */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3.5">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            <div className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-fg-faint">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={true}
                    onMouseEnter={() => handlePrefetchTab(item.href)}
                    onFocus={() => handlePrefetchTab(item.href)}
                    onClick={() => setMobileOpen(false)}
                    className={`group relative flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-all duration-200 ${
                      active
                        ? "glow-border glow-3 bg-primary-soft text-fg"
                        : "text-fg-muted hover:bg-surface-3 hover:text-fg"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-primary"
                      />
                    )}
                    <span className="flex items-center gap-2.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 transition-colors duration-150 ${
                          active
                            ? "text-primary"
                            : "text-fg-subtle group-hover:text-fg"
                        }`}
                      />
                      {item.label}
                    </span>
                    {item.href === "/alerts" && activeAlertsCount > 0 && (
                      <span className="inline-flex min-w-[18px] items-center justify-center rounded-md border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-danger">
                        {activeAlertsCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer Theme Control, Status Pill + User Block on --surface-2 */}
      <div className="glow-edge-t border-t border-border">
        <div className="space-y-2 px-3 py-2.5">
          <ThemeToggle variant="segmented" className="w-full" />
          {demoMode ? (
            <div className="glow-border glow-1 flex items-center justify-between rounded-lg border border-primary-border bg-primary-soft px-2.5 py-1.5 text-[11px] text-primary-light">
              <span className="font-semibold">Demo Dataset</span>
              <span className="text-[10px] text-fg-muted">15 cities · 45d</span>
            </div>
          ) : (
            <div className="glow-border glow-success flex items-center justify-between rounded-lg border border-success-border bg-success-soft px-2.5 py-1.5 text-[11px] text-success">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span className="dot-live-glow h-1.5 w-1.5 rounded-full" />
                Live Meta API
              </span>
              <span className="text-[10px] font-medium text-success">
                Real Data
              </span>
            </div>
          )}
        </div>

        <div className="glow-edge-t flex items-center justify-between gap-2 border-t border-border bg-surface-2 px-3.5 py-3">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-fg">
              {user.name}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <span className="inline-flex rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-primary-light">
                {user.role === "admin" ? "Super Admin" : user.role}
              </span>
              <span className="truncate text-[10.5px] text-fg-muted">
                {timezone}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            title="Sign out"
            className="rounded-md p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg text-fg">
      {/* Compact fixed desktop left sidebar (228px) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[228px] lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile / tablet drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-backdrop backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-[228px] max-w-[85vw]">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Tablet / mobile top bar */}
      <header className="glow-edge-b sticky top-0 z-20 flex h-12 items-center justify-between border-b border-border bg-surface-glass px-4 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-md p-1.5 text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
          aria-label="Open navigation"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7 shrink-0" size={28} />
          <span className="font-display text-sm font-semibold text-fg">
            ClubX Tracker
          </span>
        </div>
        <ThemeToggle variant="icon" />
      </header>

      {/* Main workspace on the right */}
      <PageTopBarProvider portalEl={topBarEl}>
        <main className="lg:pl-[228px]">
          {/* Unified 64px Top Navbar aligned flush with the ClubX Tracker sidebar header */}
          <div className="glow-edge-b sticky top-12 z-20 min-h-[64px] border-b border-border bg-surface/95 backdrop-blur-md lg:top-0 print:static print:border-b">
            <div ref={setTopBarEl} />
            <DefaultTopBarFallback pathname={pathname} />
          </div>

          <div className="mx-auto max-w-[1360px] px-4 py-5 sm:px-6 lg:px-7 lg:py-6">
            {children}
          </div>
        </main>
      </PageTopBarProvider>
    </div>
  );
}
