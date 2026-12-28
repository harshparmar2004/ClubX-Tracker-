import type { ContentKind } from "@/lib/db/types";

export interface ClassifiableMedia {
  media_product_type?: string | null;
  media_type?: string | null;
  permalink?: string | null;
}

/**
 * Classifies an Instagram Graph API media object into one of three clear content formats:
 * - "reel":     Reels (`media_product_type === "REELS"` or `/reel/` permalink)
 * - "carousel": Multi-slide Carousel posts (`media_type === "CAROUSEL_ALBUM"`)
 * - "post":     Single photo or feed post (`IMAGE` / `VIDEO` on `FEED`)
 */
export function classifyContentKind(item: ClassifiableMedia): ContentKind {
  const product = (item.media_product_type || "").toUpperCase();
  const mType = (item.media_type || "").toUpperCase();

  if (product === "REELS" || product === "REEL") {
    return "reel";
  }
  if (mType === "CAROUSEL_ALBUM" || product === "CAROUSEL_ALBUM") {
    return "carousel";
  }
  if (item.permalink && /\/reel\//i.test(item.permalink)) {
    return "reel";
  }
  return "post";
}

/**
 * Returns true for all trackable feed/profile content (Reels, Carousels, Photo/Video Posts).
 * Excludes Stories (tracked separately in `stories` table) and Ads.
 */
export function isTrackableFeedMedia(item: ClassifiableMedia): boolean {
  const product = (item.media_product_type || "").toUpperCase();
  return product !== "STORY" && product !== "STORIES" && product !== "AD";
}

export function isReelMedia(item: ClassifiableMedia): boolean {
  return classifyContentKind(item) === "reel";
}

export function isFeedPostMedia(item: ClassifiableMedia): boolean {
  if (!isTrackableFeedMedia(item)) return false;
  const kind = classifyContentKind(item);
  return kind === "carousel" || kind === "post";
}

/** Full human-readable label (never cryptic R / C / P abbreviations). */
export function getContentKindLabel(kind: ContentKind, plural = false): string {
  if (kind === "reel") return plural ? "Reels" : "Reel";
  if (kind === "carousel") return plural ? "Carousels" : "Carousel";
  return plural ? "Posts" : "Post";
}

/**
 * Formats a concise full-word summary for Carousels & Posts (e.g., "1 Carousel", "2 Posts", "1 Carousel · 1 Post").
 */
export function formatPostsCarouselsSummary(
  carouselsCount: number,
  postsCount: number
): string {
  const parts: string[] = [];
  if (carouselsCount > 0) {
    parts.push(
      `${carouselsCount} ${carouselsCount === 1 ? "Carousel" : "Carousels"}`
    );
  }
  if (postsCount > 0) {
    parts.push(`${postsCount} ${postsCount === 1 ? "Post" : "Posts"}`);
  }
  return parts.join(" · ");
}
