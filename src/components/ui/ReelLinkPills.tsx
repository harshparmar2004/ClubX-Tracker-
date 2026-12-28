"use client";

import { ArrowUpRight, Check, Copy, Film, Image as ImageIcon, Layers, Link2 } from "lucide-react";
import { useState } from "react";
import type { ContentKind } from "@/lib/db/types";
import {
  extractReelShortCode,
  formatCompact,
  formatDateTimeShort,
  formatNumber,
} from "@/lib/format";
import { getContentKindLabel } from "@/lib/metrics/media";

export interface DayReelLinkItem {
  id: string;
  permalink: string | null;
  posted_at: string;
  caption: string | null;
  views: number | null;
  content_kind?: ContentKind;
  media_type?: string | null;
}

interface ReelLinkPillsProps {
  reels: DayReelLinkItem[];
  variant?: "column" | "micro";
  timezone?: string;
  emptyLabel?: string;
}

function resolveKind(item: DayReelLinkItem): ContentKind {
  if (item.content_kind) return item.content_kind;
  if (item.media_type === "CAROUSEL_ALBUM") return "carousel";
  if (item.permalink && /\/p\//i.test(item.permalink)) return "post";
  return "reel";
}

function buildTooltip(
  item: DayReelLinkItem,
  kindIndex: number,
  timezone?: string
): string {
  const kindLabel = getContentKindLabel(resolveKind(item));
  const parts = [`${kindLabel} #${kindIndex}`];
  if (item.views !== null) {
    parts.push(`${formatNumber(item.views)} views`);
  } else {
    parts.push("No view data yet");
  }
  if (item.posted_at) {
    parts.push(formatDateTimeShort(item.posted_at, timezone));
  }
  if (item.caption) {
    const snippet =
      item.caption.length > 72 ? `${item.caption.slice(0, 72)}…` : item.caption;
    parts.push(`"${snippet}"`);
  }
  if (item.permalink) {
    parts.push(item.permalink);
  }
  return parts.join(" · ");
}

function KindIcon({ kind, className }: { kind: ContentKind; className?: string }) {
  if (kind === "carousel") return <Layers className={className} />;
  if (kind === "post") return <ImageIcon className={className} />;
  return <Film className={className} />;
}

/**
 * Displays live clickable links for uploaded Reels, Carousels, and Posts per page per day.
 * Always renders full human-readable content labels (Reel, Carousel, Post — never cryptic R/C/P).
 */
export function ReelLinkPills({
  reels,
  variant = "column",
  timezone,
  emptyLabel = "— No content",
}: ReelLinkPillsProps) {
  if (!reels || reels.length === 0) {
    if (variant === "micro") return null;
    return <span className="text-[11px] text-fg-faint">{emptyLabel}</span>;
  }

  // Count totals per kind so numbering reads cleanly: Reel 1, Reel 2, Carousel 1, Post 1
  const totalByKind: Record<ContentKind, number> = {
    reel: 0,
    carousel: 0,
    post: 0,
  };
  for (const item of reels) {
    totalByKind[resolveKind(item)]++;
  }

  const seenByKind: Record<ContentKind, number> = {
    reel: 0,
    carousel: 0,
    post: 0,
  };
  const indexed = reels.map((item) => {
    const kind = resolveKind(item);
    seenByKind[kind]++;
    return {
      item,
      kind,
      kindIndex: seenByKind[kind],
      kindTotal: totalByKind[kind],
    };
  });

  if (variant === "micro") {
    const visible = indexed.slice(0, 2);
    const extra = indexed.length - visible.length;
    return (
      <div
        className="mt-1 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5"
        onClick={(e) => e.stopPropagation()}
      >
        {visible.map(({ item, kind, kindIndex, kindTotal }) => {
          const tip = buildTooltip(item, kindIndex, timezone);
          const kindLabel = getContentKindLabel(kind);
          const microLabel =
            kindTotal > 1 ? `${kindLabel} ${kindIndex}` : kindLabel;
          const colorCls =
            kind === "reel"
              ? "text-primary-light hover:text-fg"
              : "text-info hover:text-fg";

          if (!item.permalink) {
            return (
              <span
                key={item.id}
                title={tip}
                className="text-[9px] font-medium tabular-nums text-fg-muted"
              >
                {microLabel}
              </span>
            );
          }
          return (
            <a
              key={item.id}
              href={item.permalink}
              target="_blank"
              rel="noopener noreferrer"
              title={tip}
              onClick={(e) => e.stopPropagation()}
              className={`inline-flex items-center text-[9px] font-semibold leading-none tabular-nums transition-colors duration-150 hover:underline ${colorCls}`}
            >
              {microLabel}
              <ArrowUpRight className="h-2 w-2 shrink-0 opacity-80" />
            </a>
          );
        })}
        {extra > 0 && (
          <span className="text-[8.5px] font-semibold tabular-nums text-fg-muted">
            +{extra} more
          </span>
        )}
      </div>
    );
  }

  const isMulti = indexed.length > 1;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {indexed.map(({ item, kind, kindIndex, kindTotal }) => {
        const code = extractReelShortCode(item.permalink, item.id);
        const tip = buildTooltip(item, kindIndex, timezone);
        const kindLabel = getContentKindLabel(kind);
        const prefix = kindTotal > 1 ? `${kindLabel} ${kindIndex}` : kindLabel;
        const badgeCls =
          kind === "reel"
            ? "border-border-strong bg-surface-3 text-fg hover:border-primary hover:bg-primary-soft hover:text-primary-light"
            : "border-info-border bg-info-soft text-info hover:border-info hover:text-fg";

        if (!item.permalink) {
          return (
            <span
              key={item.id}
              title={tip}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-3 px-1.5 py-0.5 text-[10.5px] font-medium text-fg-muted"
            >
              <Link2 className="h-2.5 w-2.5 shrink-0 opacity-60" />
              <span>{prefix}</span>
              <span className="font-mono text-[10px] opacity-80">/{code}</span>
            </span>
          );
        }

        return (
          <a
            key={item.id}
            href={item.permalink}
            target="_blank"
            rel="noopener noreferrer"
            title={tip}
            className={`group inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition-all duration-150 ${badgeCls}`}
          >
            <KindIcon
              kind={kind}
              className="h-2.5 w-2.5 shrink-0 opacity-80"
            />
            <span className="shrink-0 font-semibold">{prefix}</span>
            <span className="truncate font-mono text-[10px] tracking-tight opacity-85">
              /{code}
            </span>
            {!isMulti && item.views !== null && (
              <span className="shrink-0 font-sans text-[10px] font-medium tabular-nums text-fg-muted group-hover:text-primary-light">
                · {formatCompact(item.views)}
              </span>
            )}
            <ArrowUpRight className="h-2.5 w-2.5 shrink-0 opacity-75 transition-colors duration-150 group-hover:opacity-100" />
          </a>
        );
      })}
    </div>
  );
}

export function CopyLinkButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? "Copied!" : "Copy live link"}
      className="btn-secondary-dark inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-success" />
          <span className="text-success">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" />
          Copy
        </>
      )}
    </button>
  );
}
