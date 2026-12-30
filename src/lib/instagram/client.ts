import { redactSecrets } from "@/lib/crypto";
import type { AccountType } from "@/lib/db/types";
import {
  getGraphBaseForToken,
  getGraphVersionedBase,
  getUnifiedGraphVersionedBase,
  INSTAGRAM_CONFIG,
  isUnifiedLoginToken,
} from "./config";
import {
  InstagramApiError,
  type AccountPermissionsReport,
  type InstagramApiErrorBody,
  type InstagramLongTokenResponse,
  type InstagramMeResponse,
  type InstagramMediaItem,
  type InstagramShortTokenResponse,
  type InstagramStoryItem,
  type PermissionCheckItem,
  type ReelInsightsResult,
} from "./types";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitCode(code?: number): boolean {
  if (code === undefined) return false;
  return (INSTAGRAM_CONFIG.retry.rateLimitCodes as readonly number[]).includes(
    code
  );
}

function isAuthErrorCode(code?: number, status?: number): boolean {
  if (status === 401) return true;
  return code === 190 || code === 102 || code === 10;
}

function parseErrorBody(
  status: number,
  body: unknown
): InstagramApiError {
  const b = (body && typeof body === "object" ? body : {}) as InstagramApiErrorBody;
  const code = b.error?.code ?? b.code;
  const subcode = b.error?.error_subcode;
  const type = b.error?.type ?? b.error_type;
  const message = redactSecrets(
    b.error?.message ||
      b.error_message ||
      `Instagram API request failed with HTTP ${status}`
  );
  return new InstagramApiError({
    message,
    status,
    code,
    subcode,
    type,
    isRateLimit: status === 429 || isRateLimitCode(code),
    isAuthError: isAuthErrorCode(code, status),
  });
}

/**
 * Fetch wrapper with exponential backoff + jitter for Meta rate limits & transient 5xx errors.
 * Automatically promotes `access_token` query params on `graph.facebook.com` to an
 * `Authorization: Bearer` header so tokens never appear in outbound proxy URL logs,
 * and scrubs all error messages with `redactSecrets`.
 */
async function instagramFetch<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const { maxAttempts, baseDelayMs, maxDelayMs } = INSTAGRAM_CONFIG.retry;
  let lastError: unknown;

  // Move Unified Login access_token out of query string into Authorization header
  let safeUrl = url;
  const headers = new Headers(init?.headers);
  try {
    const parsedUrl = new URL(url);
    if (
      parsedUrl.hostname === "graph.facebook.com" &&
      parsedUrl.searchParams.has("access_token")
    ) {
      const token = parsedUrl.searchParams.get("access_token")!;
      parsedUrl.searchParams.delete("access_token");
      headers.set("Authorization", `Bearer ${token}`);
      safeUrl = parsedUrl.toString();
    }
  } catch {
    // Keep original URL if non-standard
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(safeUrl, {
        ...init,
        headers,
        cache: "no-store",
      });

      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { error_message: redactSecrets(text.slice(0, 300)) };
      }

      if (response.ok) {
        return parsed as T;
      }

      const apiErr = parseErrorBody(response.status, parsed);
      const shouldRetry =
        attempt < maxAttempts &&
        (apiErr.isRateLimit || response.status >= 500);

      if (!shouldRetry) {
        throw apiErr;
      }

      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterMs = retryAfterHeader
        ? Number(retryAfterHeader) * 1000
        : NaN;
      const backoff = Math.min(
        maxDelayMs,
        baseDelayMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 400)
      );
      await sleep(Number.isFinite(retryAfterMs) ? Math.min(retryAfterMs, maxDelayMs) : backoff);
      lastError = apiErr;
    } catch (err) {
      if (err instanceof InstagramApiError) {
        throw err;
      }
      lastError =
        err instanceof Error
          ? new Error(redactSecrets(err.message))
          : new Error("Instagram API request failed");
      if (attempt < maxAttempts) {
        const backoff = Math.min(
          maxDelayMs,
          baseDelayMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 300)
        );
        await sleep(backoff);
      }
    }
  }

  throw lastError instanceof Error
    ? new Error(redactSecrets(lastError.message))
    : new Error("Instagram API request failed after retries");
}

/**
 * Step 1: Build Instagram API with Instagram Login OAuth URL.
 */
export function buildInstagramAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(INSTAGRAM_CONFIG.oauthAuthorizeUrl);
  url.searchParams.set("enable_fb_login", "0");
  url.searchParams.set("force_authentication", "1");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", INSTAGRAM_CONFIG.scopes.join(","));
  url.searchParams.set("state", params.state);
  return url.toString();
}

/**
 * Step 2: Exchange authorization code for a short-lived token (1 hour).
 * POST https://api.instagram.com/oauth/access_token
 */
export async function exchangeCodeForShortLivedToken(params: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
}): Promise<InstagramShortTokenResponse> {
  // Instagram sometimes appends `#_` to codes in browser redirects
  const cleanCode = params.code.replace(/#_$/, "").trim();
  const body = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    grant_type: "authorization_code",
    redirect_uri: params.redirectUri,
    code: cleanCode,
  });

  const raw = await instagramFetch<Record<string, unknown>>(
    INSTAGRAM_CONFIG.oauthShortTokenUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    }
  );

  // Support both direct `{ access_token, user_id }` and `{ data: [{ access_token, user_id }] }`
  const entry =
    Array.isArray(raw.data) && raw.data[0]
      ? (raw.data[0] as Record<string, unknown>)
      : raw;

  if (!entry.access_token) {
    throw new InstagramApiError({
      message: "Instagram did not return an access_token during code exchange.",
      status: 502,
    });
  }

  return {
    access_token: String(entry.access_token),
    user_id: String(entry.user_id ?? ""),
    permissions: Array.isArray(entry.permissions)
      ? entry.permissions.map(String)
      : undefined,
  };
}

/**
 * Step 3: Exchange a short-lived token for a long-lived token (60 days).
 * GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=...
 */
export async function exchangeForLongLivedToken(params: {
  clientSecret: string;
  shortLivedToken: string;
}): Promise<InstagramLongTokenResponse> {
  const url = new URL(`${INSTAGRAM_CONFIG.graphBaseUrl}/access_token`);
  url.searchParams.set("grant_type", "ig_exchange_token");
  url.searchParams.set("client_secret", params.clientSecret);
  url.searchParams.set("access_token", params.shortLivedToken);

  const raw = await instagramFetch<InstagramLongTokenResponse>(url.toString());
  return {
    access_token: raw.access_token,
    token_type: raw.token_type || "bearer",
    expires_in: Number(
      raw.expires_in || INSTAGRAM_CONFIG.longLivedDefaultSeconds
    ),
  };
}

/**
 * Step 4: Refresh a long-lived token (>= 24 hours old, not yet expired).
 * GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...
 */
export async function refreshLongLivedToken(
  accessToken: string
): Promise<InstagramLongTokenResponse> {
  const url = new URL(`${INSTAGRAM_CONFIG.graphBaseUrl}/refresh_access_token`);
  url.searchParams.set("grant_type", "ig_refresh_token");
  url.searchParams.set("access_token", accessToken);

  const raw = await instagramFetch<InstagramLongTokenResponse>(url.toString());
  return {
    access_token: raw.access_token,
    token_type: raw.token_type || "bearer",
    expires_in: Number(
      raw.expires_in || INSTAGRAM_CONFIG.longLivedDefaultSeconds
    ),
  };
}

/**
 * Step 5: Identify and validate the Instagram Professional account.
 * Supports BOTH:
 * - Classic Instagram Login tokens (IGAA...): GET graph.instagram.com/v25.0/me
 * - Meta 2026 Unified Login System-User tokens (EAA...): GET graph.facebook.com/v25.0/me/assigned_instagram_accounts
 * Strictly rejects any non-Professional (Personal) account.
 */
export async function fetchAndValidateAccount(
  accessToken: string,
  options?: { preferredIgUserId?: string }
): Promise<InstagramMeResponse> {
  if (isUnifiedLoginToken(accessToken)) {
    return fetchAndValidateUnifiedAccount(accessToken, options?.preferredIgUserId);
  }

  const url = new URL(`${getGraphVersionedBase()}/me`);
  url.searchParams.set("fields", INSTAGRAM_CONFIG.meFields.join(","));
  url.searchParams.set("access_token", accessToken);

  const raw = await instagramFetch<{
    id?: string;
    user_id?: string;
    username?: string;
    account_type?: string;
    followers_count?: number | null;
  }>(url.toString());

  const accountTypeRaw = (raw.account_type || "").toUpperCase();
  const allowed = INSTAGRAM_CONFIG.allowedAccountTypes as readonly string[];

  if (!allowed.includes(accountTypeRaw)) {
    throw new InstagramApiError({
      message: `Account @${raw.username || "unknown"} has account_type "${raw.account_type || "UNKNOWN"}". ClubX Tracker only accepts Instagram Business or Creator accounts. Switch the account to Professional in Instagram Settings and reconnect.`,
      status: 400,
    });
  }

  const followersCount =
    raw.followers_count !== undefined &&
    raw.followers_count !== null &&
    !Number.isNaN(Number(raw.followers_count))
      ? Number(raw.followers_count)
      : null;

  return {
    id: String(raw.id || raw.user_id || ""),
    user_id: String(raw.user_id || raw.id || ""),
    username: String(raw.username || ""),
    account_type: accountTypeRaw as AccountType,
    raw_account_type: raw.account_type || accountTypeRaw,
    followers_count: followersCount,
    token_kind: "instagram_login",
    never_expires: false,
  };
}

interface UnifiedAssignedIgAccount {
  id: string;
  username?: string;
  name?: string;
  followers_count?: number | null;
}

/**
 * Resolves and validates the Instagram Professional account(s) attached to a
 * Meta 2026 Unified Login System-User Access Token (EAA... SUAT).
 */
async function fetchAndValidateUnifiedAccount(
  accessToken: string,
  preferredIgUserId?: string
): Promise<InstagramMeResponse> {
  const base = getUnifiedGraphVersionedBase();

  // Fast path: if we already know the page's IG Account ID, query it directly
  if (preferredIgUserId) {
    try {
      const directUrl = new URL(`${base}/${preferredIgUserId}`);
      directUrl.searchParams.set("fields", "id,username,name,followers_count");
      directUrl.searchParams.set("access_token", accessToken);
      const direct = await instagramFetch<UnifiedAssignedIgAccount>(
        directUrl.toString()
      );
      if (direct.id) {
        const followersCount =
          direct.followers_count !== undefined &&
          direct.followers_count !== null &&
          !Number.isNaN(Number(direct.followers_count))
            ? Number(direct.followers_count)
            : null;
        return {
          id: String(direct.id),
          user_id: String(direct.id),
          username: String(direct.username || direct.name || direct.id),
          account_type: "BUSINESS",
          raw_account_type: "BUSINESS",
          followers_count: followersCount,
          token_kind: "unified_suat",
          never_expires: true,
        };
      }
    } catch {
      // Fall through to discovery via /me/assigned_instagram_accounts
    }
  }

  // Primary discovery for Unified Login SUAT: GET /me/assigned_instagram_accounts
  let accounts: UnifiedAssignedIgAccount[] = [];
  try {
    const assignedUrl = new URL(`${base}/me/assigned_instagram_accounts`);
    assignedUrl.searchParams.set(
      "fields",
      "id,username,name,followers_count,media_count"
    );
    assignedUrl.searchParams.set("limit", "100");
    assignedUrl.searchParams.set("access_token", accessToken);
    const resp = await instagramFetch<PagingEnvelope<UnifiedAssignedIgAccount>>(
      assignedUrl.toString()
    );
    accounts = resp.data ?? [];
  } catch (err) {
    if (err instanceof InstagramApiError && err.isAuthError) {
      throw err;
    }
  }

  // Secondary fallback: linked FB Pages -> instagram_business_account
  if (accounts.length === 0) {
    try {
      const pagesUrl = new URL(`${base}/me/accounts`);
      pagesUrl.searchParams.set(
        "fields",
        "instagram_business_account{id,username,name,followers_count}"
      );
      pagesUrl.searchParams.set("limit", "100");
      pagesUrl.searchParams.set("access_token", accessToken);
      const resp = await instagramFetch<
        PagingEnvelope<{ instagram_business_account?: UnifiedAssignedIgAccount }>
      >(pagesUrl.toString());
      for (const item of resp.data ?? []) {
        if (item.instagram_business_account?.id) {
          accounts.push(item.instagram_business_account);
        }
      }
    } catch {
      // Ignore if token has no FB Pages access (expected on Page-less Unified Login)
    }
  }

  if (accounts.length === 0) {
    throw new InstagramApiError({
      message:
        "No Instagram Professional account is assigned to this Unified Login token. In Meta App Dashboard > API setup with Unified login, select your Instagram Business/Creator account when generating the token.",
      status: 400,
    });
  }

  const chosen =
    (preferredIgUserId
      ? accounts.find((a) => String(a.id) === String(preferredIgUserId))
      : undefined) ?? accounts[0];

  const followersCount =
    chosen.followers_count !== undefined &&
    chosen.followers_count !== null &&
    !Number.isNaN(Number(chosen.followers_count))
      ? Number(chosen.followers_count)
      : null;

  return {
    id: String(chosen.id),
    user_id: String(chosen.id),
    username: String(chosen.username || chosen.name || chosen.id),
    account_type: "BUSINESS",
    raw_account_type: "BUSINESS",
    followers_count: followersCount,
    token_kind: "unified_suat",
    never_expires: true,
    assigned_accounts: accounts.map((a) => ({
      id: String(a.id),
      username: String(a.username || a.name || a.id),
      followers_count:
        a.followers_count !== undefined &&
        a.followers_count !== null &&
        !Number.isNaN(Number(a.followers_count))
          ? Number(a.followers_count)
          : null,
    })),
  };
}

async function resolveNodePrefix(
  accessToken: string,
  igUserId?: string
): Promise<{ base: string; node: string }> {
  if (!isUnifiedLoginToken(accessToken)) {
    return { base: getGraphVersionedBase(), node: "me" };
  }
  const base = getUnifiedGraphVersionedBase();
  if (igUserId) {
    return { base, node: igUserId };
  }
  const me = await fetchAndValidateUnifiedAccount(accessToken);
  return { base, node: me.user_id };
}

interface PagingEnvelope<T> {
  data?: T[];
  paging?: { next?: string };
}

function ensurePagingAuth(
  nextUrl: string | undefined,
  accessToken: string
): string | undefined {
  if (!nextUrl) return undefined;
  try {
    const parsed = new URL(nextUrl);
    if (!parsed.searchParams.has("access_token")) {
      parsed.searchParams.set("access_token", accessToken);
    }
    return parsed.toString();
  } catch {
    return nextUrl;
  }
}

/**
 * Fetches all currently live stories from GET /{me|ig-id}/stories (24-hour visibility window).
 */
export async function fetchLiveStories(
  accessToken: string,
  maxPages = 5,
  igUserId?: string
): Promise<InstagramStoryItem[]> {
  const results: InstagramStoryItem[] = [];
  const { base, node } = await resolveNodePrefix(accessToken, igUserId);
  const firstUrl = new URL(`${base}/${node}/stories`);
  firstUrl.searchParams.set("fields", INSTAGRAM_CONFIG.storyFields.join(","));
  firstUrl.searchParams.set("limit", "50");
  firstUrl.searchParams.set("access_token", accessToken);

  let nextUrl: string | undefined = firstUrl.toString();
  let pageCount = 0;

  while (nextUrl && pageCount < maxPages) {
    pageCount++;
    const page: PagingEnvelope<{
      id: string;
      media_type?: string;
      timestamp?: string;
      permalink?: string;
    }> = await instagramFetch(nextUrl);

    for (const item of page.data ?? []) {
      results.push({
        id: String(item.id),
        media_type: item.media_type,
        timestamp: item.timestamp || new Date().toISOString(),
        permalink: item.permalink ?? null,
      });
    }
    nextUrl = ensurePagingAuth(page.paging?.next, accessToken);
  }

  return results;
}

/**
 * Fetches recent media from GET /{me|ig-id}/media.
 * Stops paginating once items are older than `sinceIso` (if supplied) or `maxPages` reached.
 */
export async function fetchRecentMedia(
  accessToken: string,
  options?: { sinceIso?: string; maxPages?: number; igUserId?: string }
): Promise<InstagramMediaItem[]> {
  const results: InstagramMediaItem[] = [];
  const maxPages = options?.maxPages ?? 5;
  const sinceMs = options?.sinceIso ? new Date(options.sinceIso).getTime() : null;

  const { base, node } = await resolveNodePrefix(accessToken, options?.igUserId);
  const firstUrl = new URL(`${base}/${node}/media`);
  firstUrl.searchParams.set("fields", INSTAGRAM_CONFIG.mediaFields.join(","));
  firstUrl.searchParams.set("limit", "50");
  firstUrl.searchParams.set("access_token", accessToken);

  let nextUrl: string | undefined = firstUrl.toString();
  let pageCount = 0;

  while (nextUrl && pageCount < maxPages) {
    pageCount++;
    const page: PagingEnvelope<{
      id: string;
      media_type?: string;
      media_product_type?: string;
      timestamp?: string;
      permalink?: string;
      caption?: string;
      like_count?: number | null;
      comments_count?: number | null;
    }> = await instagramFetch(nextUrl);

    let hitOlderThanSince = false;
    for (const item of page.data ?? []) {
      const ts = item.timestamp || new Date().toISOString();
      if (sinceMs !== null && new Date(ts).getTime() < sinceMs) {
        hitOlderThanSince = true;
      }
      const likeCount =
        item.like_count !== undefined &&
        item.like_count !== null &&
        !Number.isNaN(Number(item.like_count))
          ? Number(item.like_count)
          : null;
      const commentsCount =
        item.comments_count !== undefined &&
        item.comments_count !== null &&
        !Number.isNaN(Number(item.comments_count))
          ? Number(item.comments_count)
          : null;
      results.push({
        id: String(item.id),
        media_type: item.media_type,
        media_product_type: String(item.media_product_type || item.media_type || "FEED"),
        timestamp: ts,
        permalink: item.permalink ?? null,
        caption: item.caption ?? null,
        like_count: likeCount,
        comments_count: commentsCount,
      });
    }

    if (hitOlderThanSince) break;
    nextUrl = ensurePagingAuth(page.paging?.next, accessToken);
  }

  return results;
}

interface InsightMetricRow {
  name?: string;
  values?: Array<{ value?: number | null }>;
}

/**
 * Fetches Reel insights via GET /{media-id}/insights.
 * IMPORTANT: If the API returns an empty data set for a metric (or empty `data: []`),
 * returns `null` ("no data"), NEVER `0`.
 */
export async function fetchReelInsights(
  mediaId: string,
  accessToken: string
): Promise<ReelInsightsResult> {
  const result: ReelInsightsResult = {
    views: null,
    reach: null,
    likes: null,
    comments: null,
    shares: null,
    saved: null,
    rawMetricsReturned: [],
    emptyDataset: true,
  };

  const parseRows = (rows: InsightMetricRow[]) => {
    for (const row of rows) {
      const name = row.name;
      if (!name || !Array.isArray(row.values) || row.values.length === 0) {
        continue;
      }
      const rawVal = row.values[0]?.value;
      if (rawVal === null || rawVal === undefined || Number.isNaN(Number(rawVal))) {
        continue;
      }
      const numVal = Number(rawVal);
      result.rawMetricsReturned.push(name);
      result.emptyDataset = false;

      if (name === "views") result.views = numVal;
      else if (name === "reach") result.reach = numVal;
      else if (name === "likes") result.likes = numVal;
      else if (name === "comments") result.comments = numVal;
      else if (name === "shares") result.shares = numVal;
      else if (name === "saved") result.saved = numVal;
    }
  };

  const queryBatch = async (metrics: readonly string[]) => {
    const base = getGraphBaseForToken(accessToken);
    const url = new URL(`${base}/${mediaId}/insights`);
    url.searchParams.set("metric", metrics.join(","));
    url.searchParams.set("access_token", accessToken);
    return instagramFetch<{ data?: InsightMetricRow[] }>(url.toString());
  };

  try {
    const resp = await queryBatch(INSTAGRAM_CONFIG.reelInsightMetrics);
    parseRows(resp.data ?? []);
    return result;
  } catch (err) {
    // If Meta rejects a single metric in the combined query (e.g. code 100 invalid metric),
    // fall back to querying metrics individually so valid metrics are still captured cleanly.
    if (err instanceof InstagramApiError && err.code === 100) {
      for (const metric of INSTAGRAM_CONFIG.reelInsightMetrics) {
        try {
          const single = await queryBatch([metric]);
          parseRows(single.data ?? []);
        } catch {
          // Leave unsupported metric strictly as NULL
        }
      }
      return result;
    }
    throw err;
  }
}

/**
 * Checks every required permission & capability for a connected account,
 * returning green/red items with actionable fix hints for Settings -> Accounts.
 */
export async function checkAccountPermissions(
  accessToken: string,
  options?: {
    isDemoToken?: boolean;
    username?: string | null;
    accountType?: string | null;
    igUserId?: string | null;
  }
): Promise<AccountPermissionsReport> {
  const checkedAt = new Date().toISOString();
  const checks: PermissionCheckItem[] = [];
  const isUnified = isUnifiedLoginToken(accessToken);
  const basicScopeName = isUnified ? "instagram_basic" : "instagram_business_basic";
  const insightsScopeName = isUnified
    ? "instagram_manage_insights"
    : "instagram_business_manage_insights";

  if (options?.isDemoToken) {
    const isExpiredDemo = accessToken.includes("launch.philly");
    checks.push(
      {
        key: "me_profile",
        label: "instagram_business_basic (/me profile)",
        ok: !isExpiredDemo,
        detail: isExpiredDemo
          ? "Token expired (OAuthException 190)"
          : `Verified @${options.username || "demo"} (${options.accountType || "BUSINESS"})`,
        fixHint: isExpiredDemo
          ? "Click Reconnect to re-authorize this Instagram account via Instagram Login."
          : undefined,
      },
      {
        key: "account_type",
        label: "Professional Account (Business / Creator)",
        ok: !isExpiredDemo,
        detail: isExpiredDemo
          ? "Unable to verify while token is expired"
          : `Account type is ${options.accountType || "BUSINESS"}`,
        fixHint: isExpiredDemo
          ? "Reconnect first so /me can confirm Business or Creator status."
          : undefined,
      },
      {
        key: "stories_read",
        label: "Stories Access (/me/stories)",
        ok: !isExpiredDemo,
        detail: isExpiredDemo
          ? "Blocked by expired token"
          : "Live story polling accessible (24h window)",
        fixHint: isExpiredDemo
          ? "Reconnect and grant instagram_business_basic."
          : undefined,
      },
      {
        key: "media_read",
        label: "Media & Reels Access (/me/media)",
        ok: !isExpiredDemo,
        detail: isExpiredDemo
          ? "Blocked by expired token"
          : "Reels listing accessible (media_product_type = REELS)",
        fixHint: isExpiredDemo
          ? "Reconnect and grant instagram_business_basic."
          : undefined,
      },
      {
        key: "insights_read",
        label: "instagram_business_manage_insights (/{media-id}/insights)",
        ok: !isExpiredDemo,
        detail: isExpiredDemo
          ? "Blocked by expired token"
          : "Reel views, reach, likes, comments, shares, and saved metrics accessible",
        fixHint: isExpiredDemo
          ? "Ensure instagram_business_manage_insights is ticked during Instagram Login consent."
          : undefined,
      }
    );
    return {
      overallOk: checks.every((c) => c.ok),
      checkedAt,
      checks,
    };
  }

  // 1. Profile & account type
  let resolvedIgUserId = options?.igUserId ?? undefined;
  try {
    const me = await fetchAndValidateAccount(accessToken, {
      preferredIgUserId: resolvedIgUserId,
    });
    resolvedIgUserId = me.user_id;
    checks.push({
      key: "me_profile",
      label: isUnified
        ? `${basicScopeName} (Unified Login /assigned_instagram_accounts)`
        : `${basicScopeName} (/me profile)`,
      ok: true,
      detail: `Verified @${me.username} (ID ${me.user_id})${me.never_expires ? " · Never-expiring SUAT" : ""}`,
    });
    checks.push({
      key: "account_type",
      label: "Professional Account (Business / Creator)",
      ok: true,
      detail: `Account type: ${me.account_type}`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to verify account";
    checks.push({
      key: "me_profile",
      label: `${basicScopeName} (Account Profile)`,
      ok: false,
      detail: msg,
      fixHint: isUnified
        ? "Generate a Unified Login token in Meta App Dashboard > API setup with Unified login with an Instagram Business/Creator account assigned."
        : "Reconnect using Instagram Login and make sure the account is a Business or Creator account added as an Instagram Tester in the Meta App Dashboard.",
    });
    return { overallOk: false, checkedAt, checks };
  }

  // 2. Stories access
  try {
    const stories = await fetchLiveStories(accessToken, 1, resolvedIgUserId);
    checks.push({
      key: "stories_read",
      label: isUnified ? "Stories Access (/{ig-id}/stories)" : "Stories Access (/me/stories)",
      ok: true,
      detail: `Endpoint reachable (${stories.length} live stories returned)`,
    });
  } catch (err) {
    checks.push({
      key: "stories_read",
      label: "Stories Access",
      ok: false,
      detail: err instanceof Error ? err.message : "Failed to read stories",
      fixHint: `Verify ${basicScopeName} scope is granted on this token.`,
    });
  }

  // 3. Media + 4. Reel insights
  let sampleReelId: string | null = null;
  try {
    const media = await fetchRecentMedia(accessToken, {
      maxPages: 1,
      igUserId: resolvedIgUserId,
    });
    const reels = media.filter((m) => m.media_product_type === "REELS");
    sampleReelId = reels[0]?.id ?? null;
    checks.push({
      key: "media_read",
      label: isUnified ? "Media & Reels Access (/{ig-id}/media)" : "Media & Reels Access (/me/media)",
      ok: true,
      detail: `Fetched ${media.length} recent items (${reels.length} reels)`,
    });
  } catch (err) {
    checks.push({
      key: "media_read",
      label: "Media & Reels Access",
      ok: false,
      detail: err instanceof Error ? err.message : "Failed to read media",
      fixHint: `Confirm ${basicScopeName} permission is active for this token.`,
    });
  }

  if (sampleReelId) {
    try {
      const insights = await fetchReelInsights(sampleReelId, accessToken);
      checks.push({
        key: "insights_read",
        label: `${insightsScopeName} (/{media-id}/insights)`,
        ok: true,
        detail: insights.emptyDataset
          ? `Insights endpoint accessible on reel ${sampleReelId} (no metric values yet — stored as NULL)`
          : `Insights accessible (${insights.rawMetricsReturned.join(", ")})`,
      });
    } catch (err) {
      checks.push({
        key: "insights_read",
        label: `${insightsScopeName} (/{media-id}/insights)`,
        ok: false,
        detail:
          err instanceof Error
            ? err.message
            : "Failed to query /{media-id}/insights",
        fixHint: isUnified
          ? "In Meta App Dashboard > API setup with Unified login, click Edit permissions, enable instagram_manage_insights, and regenerate the System-User token."
          : "Reconnect the account and grant the instagram_business_manage_insights scope in Meta App Dashboard > Instagram > API setup with Instagram login.",
      });
    }
  } else {
    checks.push({
      key: "insights_read",
      label: `${insightsScopeName} (/{media-id}/insights)`,
      ok: true,
      detail:
        "No reels published on this account yet to test insights; will be checked automatically after the first reel.",
    });
  }

  return {
    overallOk: checks.every((c) => c.ok),
    checkedAt,
    checks,
  };
}
