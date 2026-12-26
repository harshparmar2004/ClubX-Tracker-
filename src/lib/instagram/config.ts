/**
 * Single source of truth for Instagram API with Instagram Login configuration.
 *
 * Uses ONLY the Instagram API with Instagram Login (host: graph.instagram.com).
 * Does NOT use Facebook Login (graph.facebook.com) and does NOT require Facebook Pages.
 * Scopes are strictly limited to instagram_business_basic and instagram_business_manage_insights.
 */

export const INSTAGRAM_CONFIG = {
  /** Current Meta Graph API version (overridable via INSTAGRAM_API_VERSION env) */
  apiVersion: process.env.INSTAGRAM_API_VERSION || "v25.0",

  /** OAuth Authorization dialog (Instagram Login only) */
  oauthAuthorizeUrl: "https://www.instagram.com/oauth/authorize",

  /** Short-lived token exchange (POST, 1-hour expiry) */
  oauthShortTokenUrl: "https://api.instagram.com/oauth/access_token",

  /** Graph API host for classic Instagram Login (IGAA... tokens) */
  graphBaseUrl: "https://graph.instagram.com",

  /** Graph API host for Meta 2026 Unified Login System-User tokens (EAA... SUAT) */
  unifiedGraphBaseUrl: "https://graph.facebook.com",

  /** Strictly required scopes — NO DMs, NO comment management, NO content publishing */
  scopes: [
    "instagram_business_basic",
    "instagram_business_manage_insights",
  ] as const,

  /** Scopes used on Meta 2026 Unified Login (SUAT) configurations */
  unifiedScopes: ["instagram_basic", "instagram_manage_insights"] as const,

  /** Only Instagram Professional accounts (Business / Creator) are allowed */
  allowedAccountTypes: ["BUSINESS", "MEDIA_CREATOR", "CREATOR"] as const,

  /** Fields requested on GET /me */
  meFields: ["id", "user_id", "username", "account_type", "followers_count"] as const,

  /** Fields requested on GET /me/stories (visible while live ~24h) */
  storyFields: ["id", "media_type", "timestamp", "permalink"] as const,

  /** Fields requested on GET /me/media (a reel is media_product_type = 'REELS') */
  mediaFields: [
    "id",
    "media_type",
    "media_product_type",
    "timestamp",
    "permalink",
    "caption",
    "like_count",
    "comments_count",
  ] as const,

  /**
   * Verified Instagram Graph API v22.0–v25.0 Reel insight metrics.
   * Note: Meta replaced legacy `plays` and `impressions` with `views`.
   */
  reelInsightMetrics: [
    "views",
    "reach",
    "likes",
    "comments",
    "shares",
    "saved",
  ] as const,

  /** Exponential backoff settings for rate limits (429 / error codes 4, 17, 32, 613, 80001) */
  retry: {
    maxAttempts: 4,
    baseDelayMs: 800,
    maxDelayMs: 12_000,
    rateLimitCodes: [4, 17, 32, 613, 80001] as const,
  },

  /** Token refresh threshold (refresh daily when token is >= 30 days old) */
  tokenRefreshAgeDays: 30,

  /** Raise expiring alert when fewer than 7 days remain */
  tokenExpiringAlertDays: 7,

  /** Default long-lived token duration (60 days in seconds) */
  longLivedDefaultSeconds: 5_184_000,
} as const;

export function getGraphVersionedBase(): string {
  return `${INSTAGRAM_CONFIG.graphBaseUrl}/${INSTAGRAM_CONFIG.apiVersion}`;
}

export function getUnifiedGraphVersionedBase(): string {
  return `${INSTAGRAM_CONFIG.unifiedGraphBaseUrl}/${INSTAGRAM_CONFIG.apiVersion}`;
}

/**
 * Detects Meta 2026 Unified Login System-User Access Tokens (EAA...) vs
 * classic standalone Instagram Login tokens (IGAA... / IGA... / IGQ...).
 */
export function isUnifiedLoginToken(accessToken: string): boolean {
  return accessToken.trim().startsWith("EAA");
}

export function getGraphBaseForToken(accessToken: string): string {
  return isUnifiedLoginToken(accessToken)
    ? getUnifiedGraphVersionedBase()
    : getGraphVersionedBase();
}
