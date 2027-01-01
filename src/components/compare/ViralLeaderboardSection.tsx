"use client";

import {
  Bookmark,
  Check,
  Copy,
  Crown,
  ExternalLink,
  Flame,
  Heart,
  Medal,
  MessageCircle,
  Share2,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { emitToast } from "@/components/ui/ToastProvider";
import {
  extractReelShortCode,
  formatCompact,
  formatNumber,
} from "@/lib/format";

export interface ViralContentItem {
  id: string;
  pageId: string;
  cityName: string;
  username: string | null;
  ownerLabel: string;
  contentKind: "reel" | "carousel" | "post";
  postedAt: string;
  postedDateKey: string;
  permalink: string | null;
  caption: string | null;
  views: number;
  reach: number | null;
  likes: number;
  comments: number;
  shares: number;
  saved: number;
  totalEngagements: number;
  engagementRatePct: number | null;
}

type FormatFilter = "all" | "reel" | "carousel" | "post";
type ViralSortKey = "views" | "likes" | "shares" | "saved" | "reach" | "engRate";

interface ViralLeaderboardSectionProps {
  title: string;
  subtitle: string;
  badgeText: string;
  variant: "month" | "overall";
  items: ViralContentItem[];
  timezone: string;
  totalFleetViews?: number | null;
}

function formatDateShort(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatKindBadge(kind: ViralContentItem["contentKind"]): {
  label: string;
  className: string;
} {
  if (kind === "reel") {
    return {
      label: "Reel",
      className:
        "border-primary-border bg-primary-soft text-primary-light",
    };
  }
  if (kind === "carousel") {
    return {
      label: "Carousel",
      className:
        "border-info-border bg-info-soft text-info",
    };
  }
  return {
    label: "Photo Post",
    className:
      "border-warning-border bg-warning-soft text-warning",
  };
}

function rankBadgeClass(rank: number): string {
  if (rank === 1) {
    return "border-warning-border bg-warning-soft text-warning font-bold";
  }
  if (rank === 2) {
    return "border-border-strong bg-surface-3 text-fg font-bold";
  }
  if (rank === 3) {
    return "border-primary-border bg-primary-soft text-primary-light font-bold";
  }
  return "border-border bg-surface-2 text-fg-muted font-semibold";
}

export function ViralLeaderboardSection({
  title,
  subtitle,
  badgeText,
  variant,
  items,
  totalFleetViews,
}: ViralLeaderboardSectionProps) {
  const [topN, setTopN] = useState<5 | 10>(5);
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [cityFilter, setCityFilter] = useState<string>("");
  const [sortBy, setSortBy] = useState<ViralSortKey>("views");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyUrl = (id: string, url: string, cityName?: string) => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(id);
    emitToast(
      cityName
        ? `Copied ${cityName} live Instagram URL`
        : "Copied live Instagram URL",
      "success"
    );
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1500);
  };

  const cities = useMemo(() => {
    return Array.from(new Set(items.map((i) => i.cityName))).sort();
  }, [items]);

  const formatCounts = useMemo(() => {
    const scoped = cityFilter
      ? items.filter((i) => i.cityName === cityFilter)
      : items;
    return {
      all: scoped.length,
      reel: scoped.filter((i) => i.contentKind === "reel").length,
      carousel: scoped.filter((i) => i.contentKind === "carousel").length,
      post: scoped.filter((i) => i.contentKind === "post").length,
    };
  }, [items, cityFilter]);

  const displayed = useMemo(() => {
    let list = items;
    if (cityFilter) {
      list = list.filter((i) => i.cityName === cityFilter);
    }
    if (formatFilter !== "all") {
      list = list.filter((i) => i.contentKind === formatFilter);
    }
    const sorted = [...list].sort((a, b) => {
      if (sortBy === "likes") return b.likes - a.likes || b.views - a.views;
      if (sortBy === "shares") return b.shares - a.shares || b.views - a.views;
      if (sortBy === "saved") return b.saved - a.saved || b.views - a.views;
      if (sortBy === "reach") {
        return (b.reach ?? -1) - (a.reach ?? -1) || b.views - a.views;
      }
      if (sortBy === "engRate") {
        return (
          (b.engagementRatePct ?? -1) - (a.engagementRatePct ?? -1) ||
          b.views - a.views
        );
      }
      return b.views - a.views;
    });
    return sorted.slice(0, topN);
  }, [items, cityFilter, formatFilter, sortBy, topN]);

  const totals = useMemo(() => {
    const views = displayed.reduce((s, i) => s + i.views, 0);
    const reach = displayed.reduce((s, i) => s + (i.reach ?? 0), 0);
    const hasReach = displayed.some((i) => i.reach !== null);
    const likes = displayed.reduce((s, i) => s + i.likes, 0);
    const comments = displayed.reduce((s, i) => s + i.comments, 0);
    const shares = displayed.reduce((s, i) => s + i.shares, 0);
    const saved = displayed.reduce((s, i) => s + i.saved, 0);
    const eng = likes + comments + shares + saved;
    const engRate =
      hasReach && reach > 0 ? Math.round((eng / reach) * 1000) / 10 : null;
    return { views, reach, hasReach, likes, comments, shares, saved, eng, engRate };
  }, [displayed]);

  const HeaderIcon = variant === "month" ? Flame : Trophy;
  const iconTone =
    variant === "month" ? "text-warning" : "text-primary-light";

  return (
    <section className="card-surface overflow-hidden">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2 px-5 py-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface-3">
            <HeaderIcon className={`h-4 w-4 ${iconTone}`} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-[14.5px] font-semibold text-fg">
                {title}
              </h2>
              <span className="rounded-md border border-border-strong bg-surface-3 px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                {badgeText}
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-fg-muted">{subtitle}</p>
          </div>
        </div>

        {/* Combined Top N Quick Stat Strip */}
        {displayed.length > 0 && (
          <div className="glow-border glow-1 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface px-3 py-1.5 text-[11px] tabular-nums">
            <div>
              <span className="text-fg-subtle">Top {displayed.length} Views </span>
              <strong className="font-bold text-fg">
                {formatCompact(totals.views)}
              </strong>
            </div>
            <span className="h-3 w-px bg-border-strong" />
            <div>
              <span className="text-fg-subtle">Likes </span>
              <strong className="font-bold text-fg">
                {formatCompact(totals.likes)}
              </strong>
            </div>
            <span className="h-3 w-px bg-border-strong" />
            <div>
              <span className="text-fg-subtle">Shares </span>
              <strong className="font-bold text-primary-light">
                {formatCompact(totals.shares)}
              </strong>
            </div>
          </div>
        )}
      </div>

      {/* Clean Single-Row Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Top 5 / Top 10 Switch */}
          <div className="seg-group inline-flex h-8 items-center text-[11px]">
            <button
              type="button"
              onClick={() => setTopN(5)}
              className={`inline-flex h-7 items-center rounded-[6px] px-2.5 font-semibold transition-colors ${
                topN === 5 ? "seg-item-active" : "seg-item"
              }`}
            >
              Top 5
            </button>
            <button
              type="button"
              onClick={() => setTopN(10)}
              className={`inline-flex h-7 items-center rounded-[6px] px-2.5 font-semibold transition-colors ${
                topN === 10 ? "seg-item-active" : "seg-item"
              }`}
            >
              Top 10
            </button>
          </div>

          {/* Format Chips */}
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: `All (${formatCounts.all})` },
                { id: "reel", label: `Reels (${formatCounts.reel})` },
                { id: "carousel", label: `Carousels (${formatCounts.carousel})` },
                { id: "post", label: `Photo Posts (${formatCounts.post})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFormatFilter(f.id)}
                className={`h-7 rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                  formatFilter === f.id ? "chip-filter-active" : "chip-filter"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls: City + Sort */}
        <div className="flex flex-wrap items-center gap-2">
          {cities.length > 1 && (
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              aria-label={`Filter ${title} by city`}
              className="input-dark h-8 rounded-lg px-2.5 text-xs font-medium"
            >
              <option value="">All Cities ({cities.length})</option>
              {cities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ViralSortKey)}
            aria-label={`Sort ${title}`}
            className="input-dark h-8 rounded-lg px-2.5 text-xs font-semibold"
          >
            <option value="views">Sort: Most Views</option>
            <option value="likes">Sort: Most Likes</option>
            <option value="shares">Sort: Most Shares</option>
            <option value="saved">Sort: Most Saves</option>
            <option value="reach">Sort: Highest Reach</option>
            <option value="engRate">Sort: Eng. Rate %</option>
          </select>
        </div>
      </div>

      {/* Top-3 Viral Podium Strip */}
      {displayed.length >= 2 && (
        <div className="grid grid-cols-1 gap-3 border-b border-border bg-bg/40 p-4 md:grid-cols-3">
          {displayed.slice(0, 3).map((item, idx) => {
            const rank = idx + 1;
            const kindBadge = formatKindBadge(item.contentKind);
            const podiumSurface =
              rank === 1
                ? "podium-gold border-warning-border/80 glow-warning"
                : rank === 2
                  ? "podium-silver border-border-strong glow-1"
                  : "podium-bronze border-primary-border/70 glow-2";
            const rankChip =
              rank === 1
                ? "border-warning-border bg-warning-soft text-warning"
                : rank === 2
                  ? "border-border-strong bg-surface-3 text-fg"
                  : "border-primary-border bg-primary-soft text-primary-light";
            const cleanUrl = item.permalink
              ? item.permalink
                  .replace(/^https?:\/\/(www\.)?/, "")
                  .replace(/\/$/, "")
              : null;

            return (
              <div
                key={`podium-${item.id}`}
                className={`glow-border relative flex flex-col justify-between rounded-xl border p-3.5 transition-transform duration-200 hover:-translate-y-[1px] ${podiumSurface}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${rankChip}`}
                    >
                      {rank === 1 ? (
                        <Crown className="h-3 w-3" />
                      ) : (
                        <Medal className="h-3 w-3" />
                      )}
                      #{rank} Viral
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${kindBadge.className}`}
                    >
                      {kindBadge.label}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/pages/${item.pageId}`}
                        className="font-display block truncate text-[14px] font-bold text-fg transition-colors hover:text-primary-light"
                      >
                        {item.cityName}
                      </Link>
                      <div className="truncate text-[10.5px] text-fg-muted">
                        {item.username ? `@${item.username}` : item.ownerLabel} ·{" "}
                        {formatDateShort(item.postedDateKey)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-display text-[20px] font-bold leading-none text-fg">
                        {formatCompact(item.views)}
                      </div>
                      <div className="mt-0.5 text-[10px] font-medium text-fg-subtle">
                        {formatNumber(item.views)} views
                      </div>
                    </div>
                  </div>

                  {item.caption && (
                    <p
                      className="mt-2 line-clamp-1 text-[11px] text-fg-muted"
                      title={item.caption}
                    >
                      {item.caption.replace(/\s+/g, " ").trim()}
                    </p>
                  )}
                </div>

                <div className="mt-3 space-y-2 border-t border-border/70 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] tabular-nums text-fg-muted">
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3 w-3 text-danger" />
                      <strong className="text-fg">{formatCompact(item.likes)}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Share2 className="h-3 w-3 text-primary-light" />
                      <strong className="text-fg">{formatCompact(item.shares)}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Bookmark className="h-3 w-3 text-fg-subtle" />
                      <strong className="text-fg">{formatCompact(item.saved)}</strong>
                    </span>
                    <span className="font-semibold text-success">
                      {item.engagementRatePct !== null
                        ? `${item.engagementRatePct}% eng`
                        : "—"}
                    </span>
                  </div>

                  {item.permalink && cleanUrl && (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={item.permalink}
                        target="_blank"
                        rel="noreferrer"
                        title={item.permalink}
                        className="inline-flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg border border-primary-border/70 bg-primary-soft px-2 py-1 font-mono text-[10px] font-medium text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
                      >
                        <span className="truncate">{cleanUrl}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </a>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyUrl(`podium-${item.id}`, item.permalink!, item.cityName)
                        }
                        title="Copy live Instagram URL"
                        className="btn-secondary-dark inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-lg"
                      >
                        {copiedId === `podium-${item.id}` ? (
                          <Check className="h-3 w-3 text-success" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Table */}
      {displayed.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-fg-muted">
          No content with recorded views matches this filter yet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] table-fixed border-collapse text-left text-xs">
            <colgroup>
              <col className="w-[5%]" />
              <col className="w-[15%]" />
              <col className="w-[9%]" />
              <col className="w-[24%]" />
              <col className="w-[11%]" />
              <col className="w-[10%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
            </colgroup>
            <thead className="bg-surface-2">
              <tr className="border-b border-border text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">
                <th className="border-r border-border px-3 py-2.5 text-center">
                  Rank
                </th>
                <th className="border-r border-border px-3 py-2.5">
                  Page &amp; Handler
                </th>
                <th className="border-r border-border px-3 py-2.5 text-center">
                  Format
                </th>
                <th className="border-r border-border px-3 py-2.5">
                  Date &amp; Live Post URL
                </th>
                <th className="border-r border-border px-3 py-2.5 text-right">
                  Views
                </th>
                <th className="border-r border-border px-3 py-2.5 text-right">
                  Reach
                </th>
                <th className="border-r border-border px-3 py-2.5 text-right">
                  Likes &amp; Cmt
                </th>
                <th className="border-r border-border px-3 py-2.5 text-right">
                  Shares &amp; Saves
                </th>
                <th className="px-3 py-2.5 text-right">
                  Eng. % / Link
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {displayed.map((item, idx) => {
                const rank = idx + 1;
                const kindBadge = formatKindBadge(item.contentKind);
                const shortCode = extractReelShortCode(item.permalink);
                const reachRatio =
                  item.reach !== null && item.views > 0
                    ? Math.round((item.reach / item.views) * 100)
                    : null;
                const fleetShare =
                  totalFleetViews && totalFleetViews > 0
                    ? Math.round((item.views / totalFleetViews) * 1000) / 10
                    : null;

                return (
                  <tr
                    key={item.id}
                    className="transition-colors duration-150 hover:bg-surface-3"
                  >
                    {/* Rank */}
                    <td className="border-r border-border px-2.5 py-2.5 text-center">
                      <span
                        className={`inline-flex h-6 min-w-[26px] items-center justify-center rounded-md border px-1.5 text-[11px] tabular-nums ${rankBadgeClass(rank)}`}
                      >
                        #{rank}
                      </span>
                    </td>

                    {/* Page & Handler */}
                    <td className="border-r border-border px-3 py-2.5">
                      <Link
                        href={`/pages/${item.pageId}`}
                        className="block truncate font-semibold text-fg transition-colors hover:text-primary-light"
                      >
                        {item.cityName}
                      </Link>
                      <div className="mt-0.5 truncate text-[10.5px] text-fg-muted">
                        {item.username ? `@${item.username}` : ""}
                        {item.ownerLabel ? ` · ${item.ownerLabel}` : ""}
                      </div>
                    </td>

                    {/* Format */}
                    <td className="border-r border-border px-2.5 py-2.5 text-center">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${kindBadge.className}`}
                      >
                        {kindBadge.label}
                      </span>
                    </td>

                    {/* Date, Caption & Live Post URL */}
                    <td className="border-r border-border px-3 py-2.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold tabular-nums text-fg">
                          {formatDateShort(item.postedDateKey)}
                        </span>
                      </div>
                      {item.caption && (
                        <div
                          className="mt-0.5 truncate text-[10.5px] text-fg-muted"
                          title={item.caption}
                        >
                          {item.caption.replace(/\s+/g, " ").trim()}
                        </div>
                      )}
                      {item.permalink && (
                        <div className="mt-1 flex items-center gap-1 min-w-0">
                          <a
                            href={item.permalink}
                            target="_blank"
                            rel="noreferrer"
                            title={item.permalink}
                            className="inline-flex min-w-0 items-center gap-1 truncate rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary-light transition-colors hover:bg-surface-3 hover:text-fg"
                          >
                            <span className="truncate">
                              {item.permalink.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                            </span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyUrl(item.id, item.permalink!, item.cityName)
                            }
                            title="Copy live Instagram post URL"
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border bg-surface-2 text-fg-muted transition-colors hover:bg-surface-3 hover:text-fg"
                          >
                            {copiedId === item.id ? (
                              <Check className="h-2.5 w-2.5 text-success" />
                            ) : (
                              <Copy className="h-2.5 w-2.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Views */}
                    <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                      <div className="font-display text-[13px] font-bold text-fg">
                        {formatNumber(item.views)}
                      </div>
                      {fleetShare !== null && fleetShare > 0 && (
                        <div className="mt-0.5 text-[10px] text-fg-subtle">
                          {fleetShare}% of total
                        </div>
                      )}
                    </td>

                    {/* Reach */}
                    <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                      <div className="font-semibold text-fg">
                        {item.reach !== null ? formatNumber(item.reach) : "—"}
                      </div>
                      {reachRatio !== null && (
                        <div className="mt-0.5 text-[10px] text-fg-subtle">
                          {reachRatio}% unique
                        </div>
                      )}
                    </td>

                    {/* Likes & Comments */}
                    <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                      <div className="inline-flex items-center justify-end gap-1 font-semibold text-fg">
                        <Heart className="h-3 w-3 text-danger" />
                        {formatNumber(item.likes)}
                      </div>
                      <div className="mt-0.5 inline-flex items-center justify-end gap-1 text-[10px] text-fg-subtle w-full">
                        <MessageCircle className="h-2.5 w-2.5" />
                        {formatNumber(item.comments)}
                      </div>
                    </td>

                    {/* Shares & Saves */}
                    <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                      <div className="inline-flex items-center justify-end gap-1 font-semibold text-fg">
                        <Share2 className="h-3 w-3 text-primary-light" />
                        {formatNumber(item.shares)}
                      </div>
                      <div className="mt-0.5 inline-flex items-center justify-end gap-1 text-[10px] text-fg-subtle w-full">
                        <Bookmark className="h-2.5 w-2.5" />
                        {formatNumber(item.saved)}
                      </div>
                    </td>

                    {/* Eng % & Link */}
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <div className="flex items-center justify-end gap-1.5">
                        <span
                          className={`text-[11px] font-bold ${
                            (item.engagementRatePct ?? 0) >= 5
                              ? "text-success"
                              : (item.engagementRatePct ?? 0) >= 2
                                ? "text-primary-light"
                                : "text-fg-muted"
                          }`}
                        >
                          {item.engagementRatePct !== null
                            ? `${item.engagementRatePct}%`
                            : "—"}
                        </span>
                        {item.permalink && (
                          <a
                            href={item.permalink}
                            target="_blank"
                            rel="noreferrer"
                            title={`Open ${item.cityName} ${kindBadge.label} on Instagram`}
                            className="btn-secondary-dark inline-flex h-6 w-6 items-center justify-center rounded-md"
                          >
                            <ExternalLink className="h-3 w-3 text-primary-light" />
                          </a>
                        )}
                      </div>
                      <div className="mt-0.5 text-[9.5px] text-fg-subtle">
                        {formatCompact(item.totalEngagements)} eng
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>

            {/* Summary Footer Row */}
            <tfoot className="border-t-2 border-border-strong bg-surface-2 font-semibold text-fg">
              <tr>
                <td
                  colSpan={4}
                  className="border-r border-border px-3.5 py-2.5 text-xs"
                >
                  Top {displayed.length} Combined Total
                </td>
                <td className="border-r border-border px-3 py-2.5 text-right font-bold tabular-nums">
                  {formatNumber(totals.views)}
                </td>
                <td className="border-r border-border px-3 py-2.5 text-right tabular-nums text-fg-muted">
                  {totals.hasReach ? formatNumber(totals.reach) : "—"}
                </td>
                <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                  <div>{formatNumber(totals.likes)}</div>
                  <div className="text-[10px] font-normal text-fg-subtle">
                    {formatNumber(totals.comments)} cmt
                  </div>
                </td>
                <td className="border-r border-border px-3 py-2.5 text-right tabular-nums">
                  <div>{formatNumber(totals.shares)}</div>
                  <div className="text-[10px] font-normal text-fg-subtle">
                    {formatNumber(totals.saved)} saved
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {totals.engRate !== null ? `${totals.engRate}%` : "—"}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
