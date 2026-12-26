export function formatNumber(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return new Intl.NumberFormat("en-US").format(Math.round(val));
}

export function formatCompact(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (Math.abs(val) < 1000) return String(Math.round(val));
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

export function formatPct(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val.toFixed(1)}%`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

export function formatDateShort(dateOrIso: string | null | undefined): string {
  if (!dateOrIso) return "—";
  const d =
    dateOrIso.length === 10
      ? new Date(`${dateOrIso}T12:00:00Z`)
      : new Date(dateOrIso);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

export function formatDateTimeShort(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: timeZone || "UTC",
  }).format(new Date(iso));
}

/**
 * Extracts a compact short identifier from a live Instagram reel permalink
 * (e.g. `https://www.instagram.com/reel/D9kX4mP2vLq/` -> `D9kX4m`).
 * Keeps full live URL intact for `<a href={permalink}>`.
 */
export function extractReelShortCode(
  permalink: string | null | undefined,
  fallbackId?: string
): string {
  if (permalink) {
    try {
      const url = new URL(permalink);
      const parts = url.pathname.split("/").filter(Boolean);
      const reelIdx = parts.findIndex(
        (seg) => seg === "reel" || seg === "reels" || seg === "p"
      );
      const rawCode =
        reelIdx >= 0 && parts[reelIdx + 1]
          ? parts[reelIdx + 1]
          : parts[parts.length - 1] ?? "";
      if (rawCode) {
        return rawCode.length > 6 ? rawCode.slice(0, 6) : rawCode;
      }
    } catch {
      // Fallback to raw substring parsing if URL is non-standard
      const cleaned = permalink.replace(/\/+$/, "");
      const seg = cleaned.split("/").pop() ?? "";
      if (seg) return seg.length > 6 ? seg.slice(0, 6) : seg;
    }
  }
  if (fallbackId) {
    return fallbackId.length > 6 ? fallbackId.slice(-6) : fallbackId;
  }
  return "reel";
}

export function formatShortReelUrl(
  permalink: string | null | undefined,
  fallbackId?: string
): string {
  const code = extractReelShortCode(permalink, fallbackId);
  return `ig.me/${code}`;
}
