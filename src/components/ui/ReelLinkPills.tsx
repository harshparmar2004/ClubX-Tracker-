"use client";

import { ArrowUpRight, Check, Copy, Link2 } from "lucide-react";
import { useState } from "react";
import {
  extractReelShortCode,
  formatCompact,
  formatDateTimeShort,
  formatNumber,
} from "@/lib/format";

export interface DayReelLinkItem {
  id: string;
  permalink: string | null;
  posted_at: string;
  caption: string | null;
  views: number | null;
}

interface ReelLinkPillsProps {
  reels: DayReelLinkItem[];
  variant?: "column" | "micro";
  timezone?: string;
  emptyLabel?: string;
}

function buildTooltip(
  reel: DayReelLinkItem,
  idx: number,
  timezone?: string
): string {
  const parts = [`Reel #${idx + 1}`];
  if (reel.views !== null) {
    parts.push(`${formatNumber(reel.views)} views`);
  } else {
    parts.push("No view data yet");
  }
  if (reel.posted_at) {
    parts.push(formatDateTimeShort(reel.posted_at, timezone));
  }
  if (reel.caption) {
    const snippet =
      reel.caption.length > 72 ? `${reel.caption.slice(0, 72)}…` : reel.caption;
    parts.push(`"${snippet}"`);
  }
  if (reel.permalink) {
    parts.push(reel.permalink);
  }
  return parts.join(" · ");
}

/**
 * Displays live clickable short links for 1, 2, 3+ uploaded reels per page per day.
 * - `column`: Monospace pill chips on --surface-3 with purple hover.
 * - `micro`: Ultra-compact `R1↗ R2↗ R3↗` links inside dense 7-day matrix cells.
 */
export function ReelLinkPills({
  reels,
  variant = "column",
  timezone,
  emptyLabel = "— No reel",
}: ReelLinkPillsProps) {
  if (!reels || reels.length === 0) {
    if (variant === "micro") return null;
    return <span className="text-[11px] text-fg-faint">{emptyLabel}</span>;
  }

  if (variant === "micro") {
    const visible = reels.slice(0, 3);
    const extra = reels.length - visible.length;
    return (
      <div
        className="mt-1.5 flex items-center justify-center gap-1 whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        {visible.map((reel, idx) => {
          const tip = buildTooltip(reel, idx, timezone);
          if (!reel.permalink) {
            return (
              <span
                key={reel.id}
                title={tip}
                className="text-[9px] font-medium tabular-nums text-fg-muted"
              >
                R{idx + 1}
              </span>
            );
          }
          return (
            <a
              key={reel.id}
              href={reel.permalink}
              target="_blank"
              rel="noopener noreferrer"
              title={tip}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center text-[9px] font-semibold leading-none tabular-nums text-primary-light transition-colors duration-150 hover:text-fg hover:underline"
            >
              R{idx + 1}
              <ArrowUpRight className="h-2 w-2 shrink-0 opacity-80" />
            </a>
          );
        })}
        {extra > 0 && (
          <span className="text-[8.5px] font-semibold tabular-nums text-fg-muted">
            +{extra}
          </span>
        )}
      </div>
    );
  }

  const isMulti = reels.length > 1;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {reels.map((reel, idx) => {
        const code = extractReelShortCode(reel.permalink, reel.id);
        const tip = buildTooltip(reel, idx, timezone);
        const label = isMulti ? `R${idx + 1} /${code}` : `reel/${code}`;

        if (!reel.permalink) {
          return (
            <span
              key={reel.id}
              title={tip}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface-3 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-fg-muted"
            >
              <Link2 className="h-2.5 w-2.5 shrink-0 opacity-60" />
              {label}
            </span>
          );
        }

        return (
          <a
            key={reel.id}
            href={reel.permalink}
            target="_blank"
            rel="noopener noreferrer"
            title={tip}
            className="group inline-flex max-w-full items-center gap-1 rounded-md border border-border-strong bg-surface-3 px-1.5 py-0.5 text-[10.5px] font-medium text-fg transition-all duration-150 hover:border-primary hover:bg-primary-soft hover:text-primary-light"
          >
            <span className="truncate font-mono tracking-tight">{label}</span>
            {!isMulti && reel.views !== null && (
              <span className="shrink-0 font-sans text-[10px] font-medium tabular-nums text-fg-muted group-hover:text-primary-light">
                · {formatCompact(reel.views)}
              </span>
            )}
            <ArrowUpRight className="h-2.5 w-2.5 shrink-0 text-fg-muted transition-colors duration-150 group-hover:text-primary" />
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
      title={copied ? "Copied!" : "Copy live reel link"}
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
