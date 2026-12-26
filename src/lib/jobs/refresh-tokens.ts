import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  getPageWithDecryptedToken,
  insertTokenLog,
  listPagesSafe,
  raiseAlertIfEnabled,
  updatePageFields,
  type AccessContext,
} from "@/lib/db/repository";
import { refreshLongLivedToken } from "@/lib/instagram/client";
import { INSTAGRAM_CONFIG, isUnifiedLoginToken } from "@/lib/instagram/config";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

export interface TokenRefreshOutcome {
  pageId: string;
  cityName: string;
  action: "refreshed" | "skipped_fresh" | "failed" | "warning";
  daysLeft: number | null;
  detail: string;
}

/**
 * Daily Token Refresh Job:
 * 1. For every connected page with a token >= 30 days old (and not expired), calls
 *    GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token
 * 2. Encrypts and stores the refreshed token + updated issued_at / expires_at.
 * 3. Logs every refresh / failure / expiry warning to `token_logs`.
 * 4. Raises `token_failed` if refresh fails or token is already expired.
 * 5. Raises `token_expiring` if a token has < 7 days left.
 * Isolates failures per account so one failing account never blocks others.
 */
export async function runRefreshTokensJob(now = new Date()): Promise<{
  ranAt: string;
  checked: number;
  refreshed: number;
  failed: number;
  warnings: number;
  outcomes: TokenRefreshOutcome[];
}> {
  const pages = await listPagesSafe(SYSTEM_CTX);
  const outcomes: TokenRefreshOutcome[] = [];

  for (const page of pages) {
    if (!page.is_connected || page.status === "paused") continue;

    const nowMs = now.getTime();
    const expiresMs = page.token_expires_at
      ? new Date(page.token_expires_at).getTime()
      : null;

    // Unified Login System-User Access Tokens (SUAT) never expire -> skip refresh cleanly
    if (expiresMs === null) {
      outcomes.push({
        pageId: page.id,
        cityName: page.city_name,
        action: "skipped_fresh",
        daysLeft: null,
        detail: "Never-expiring Unified Login System-User token (no refresh needed).",
      });
      continue;
    }

    const issuedMs = page.token_issued_at
      ? new Date(page.token_issued_at).getTime()
      : null;

    const daysLeft =
      expiresMs !== null ? Math.ceil((expiresMs - nowMs) / 86_400_000) : null;
    const ageDays =
      issuedMs !== null
        ? Math.floor((nowMs - issuedMs) / 86_400_000)
        : daysLeft !== null
          ? 60 - daysLeft
          : 31;

    // Already expired -> cannot refresh via API; mark error & alert
    if (expiresMs !== null && expiresMs <= nowMs) {
      const msg = "Access token has expired and must be reconnected via Instagram Login.";
      await updatePageFields(SYSTEM_CTX, page.id, {
        status: "error",
        last_error: msg,
      });
      await insertTokenLog(SYSTEM_CTX, {
        page_id: page.id,
        action: "fail",
        detail: msg,
      });
      await raiseAlertIfEnabled(SYSTEM_CTX, {
        page_id: page.id,
        type: "token_failed",
        message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} token has expired. Reconnect via Instagram Login.`,
      });
      outcomes.push({
        pageId: page.id,
        cityName: page.city_name,
        action: "failed",
        daysLeft,
        detail: msg,
      });
      continue;
    }

    // Needs refresh if >= 30 days old (and >= 24h old per Meta requirement)
    if (ageDays >= INSTAGRAM_CONFIG.tokenRefreshAgeDays) {
      try {
        const withToken = await getPageWithDecryptedToken(SYSTEM_CTX, page.id);
        const token = withToken?.accessToken;
        if (!token) continue;

        if (isUnifiedLoginToken(token)) {
          await updatePageFields(SYSTEM_CTX, page.id, {
            token_expires_at: null,
          });
          outcomes.push({
            pageId: page.id,
            cityName: page.city_name,
            action: "skipped_fresh",
            daysLeft: null,
            detail: "Unified Login System-User token (never expires).",
          });
          continue;
        }

        let newAccessToken = token;
        let expiresIn: number = INSTAGRAM_CONFIG.longLivedDefaultSeconds;

        if (isDemoModeEnabled() && token.startsWith("demo_ig_token_")) {
          // Simulated successful 60-day refresh in demo mode
          newAccessToken = `${token.split("_ref_")[0]}_ref_${Date.now()}`;
        } else {
          const refreshed = await refreshLongLivedToken(token);
          newAccessToken = refreshed.access_token;
          expiresIn = refreshed.expires_in;
        }

        const newIssuedAt = now.toISOString();
        const newExpiresAt = new Date(nowMs + expiresIn * 1000).toISOString();

        await updatePageFields(SYSTEM_CTX, page.id, {
          access_token_plaintext: newAccessToken,
          token_issued_at: newIssuedAt,
          token_expires_at: newExpiresAt,
          status: "active",
          last_error: null,
        });

        const detail = `Refreshed long-lived token (valid for ${Math.round(expiresIn / 86400)} days).`;
        await insertTokenLog(SYSTEM_CTX, {
          page_id: page.id,
          action: "refresh",
          detail,
        });

        outcomes.push({
          pageId: page.id,
          cityName: page.city_name,
          action: "refreshed",
          daysLeft: Math.round(expiresIn / 86400),
          detail,
        });
        continue;
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : "Token refresh request failed";
        await updatePageFields(SYSTEM_CTX, page.id, {
          last_error: errMsg,
        });
        await insertTokenLog(SYSTEM_CTX, {
          page_id: page.id,
          action: "fail",
          detail: errMsg,
        });
        await raiseAlertIfEnabled(SYSTEM_CTX, {
          page_id: page.id,
          type: "token_failed",
          message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} token refresh failed: ${errMsg}`,
        });

        // If also under 7 days remaining, raise expiring warning too
        if (
          daysLeft !== null &&
          daysLeft < INSTAGRAM_CONFIG.tokenExpiringAlertDays
        ) {
          await raiseAlertIfEnabled(SYSTEM_CTX, {
            page_id: page.id,
            type: "token_expiring",
            message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} token expires in ${daysLeft} day(s).`,
          });
        }

        outcomes.push({
          pageId: page.id,
          cityName: page.city_name,
          action: "failed",
          daysLeft,
          detail: errMsg,
        });
        continue;
      }
    }

    // Under 7 days remaining (even if refresh was skipped for any reason)
    if (daysLeft !== null && daysLeft < INSTAGRAM_CONFIG.tokenExpiringAlertDays) {
      const detail = `Access token expires in ${daysLeft} day(s).`;
      await insertTokenLog(SYSTEM_CTX, {
        page_id: page.id,
        action: "expire_warning",
        detail,
      });
      await raiseAlertIfEnabled(SYSTEM_CTX, {
        page_id: page.id,
        type: "token_expiring",
        message: `${page.city_name}${page.username ? ` (@${page.username})` : ""} token expires in ${daysLeft} day(s).`,
      });
      outcomes.push({
        pageId: page.id,
        cityName: page.city_name,
        action: "warning",
        daysLeft,
        detail,
      });
      continue;
    }

    outcomes.push({
      pageId: page.id,
      cityName: page.city_name,
      action: "skipped_fresh",
      daysLeft,
      detail: `Token is ${ageDays} day(s) old (${daysLeft ?? "?"} days left); refresh not due yet.`,
    });
  }

  return {
    ranAt: now.toISOString(),
    checked: outcomes.length,
    refreshed: outcomes.filter((o) => o.action === "refreshed").length,
    failed: outcomes.filter((o) => o.action === "failed").length,
    warnings: outcomes.filter((o) => o.action === "warning").length,
    outcomes,
  };
}
