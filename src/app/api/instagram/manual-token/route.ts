import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { redactSecrets } from "@/lib/crypto";
import {
  createOrUpsertPage,
  getMetaCredentialsInternal,
  insertTokenLog,
  recordAuditLog,
} from "@/lib/db/repository";
import {
  checkAccountPermissions,
  exchangeForLongLivedToken,
  fetchAndValidateAccount,
} from "@/lib/instagram/client";
import { INSTAGRAM_CONFIG, isUnifiedLoginToken } from "@/lib/instagram/config";
import { syncSinglePage, type PageSyncResult } from "@/lib/jobs/sync-hourly";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const ip = getClientIp(request);
  const rl = checkRateLimit({
    key: `manual-token:${auth.user.id}:${ip}`,
    limit: 30,
    windowMs: 5 * 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many token verification attempts. Try again in ${rl.retryAfterSeconds}s.`,
      },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    pageId?: string;
    cityName?: string;
    ownerLabel?: string;
    igUserId?: string;
    accessToken?: string;
    exchangeForLongLived?: boolean;
    expiresInDays?: number;
    testOnly?: boolean;
    autoSync?: boolean;
  };

  const rawToken = (body.accessToken || "").trim();
  const preferredIgUserId = (body.igUserId || "").trim() || undefined;

  if (!rawToken) {
    return NextResponse.json(
      { error: "Access token is required." },
      { status: 400 }
    );
  }

  try {
    const isUnified = isUnifiedLoginToken(rawToken);
    let finalToken = rawToken;
    let expiresInSeconds =
      (body.expiresInDays && body.expiresInDays > 0
        ? body.expiresInDays
        : 60) * 86_400;

    // Classic Instagram Login short-lived -> long-lived exchange (skipped for Unified Login SUATs which never expire)
    if (!isUnified && body.exchangeForLongLived && !body.testOnly) {
      const creds = await getMetaCredentialsInternal(auth.ctx);
      if (creds.metaAppSecret) {
        try {
          const exchanged = await exchangeForLongLivedToken({
            clientSecret: creds.metaAppSecret,
            shortLivedToken: rawToken,
          });
          finalToken = exchanged.access_token;
          expiresInSeconds = exchanged.expires_in;
        } catch {
          // Token may already be long-lived; proceed to validate directly
          expiresInSeconds = INSTAGRAM_CONFIG.longLivedDefaultSeconds;
        }
      }
    }

    // 1. Live validation against Meta (supports both EAA... Unified Login SUAT and IGAA... tokens)
    const me = await fetchAndValidateAccount(finalToken, {
      preferredIgUserId,
    });

    // If the user typed a specific IG Account ID, verify it matches the resolved account
    if (preferredIgUserId && String(me.user_id) !== String(preferredIgUserId)) {
      return NextResponse.json(
        {
          error: `Instagram Account ID mismatch: entered "${preferredIgUserId}", but this token resolved to @${me.username} (ID ${me.user_id}). Check the ID or leave it blank to auto-detect.`,
        },
        { status: 400 }
      );
    }

    // 2. Live capability & permission verification (Profile, Stories, Media/Reels, Insights)
    const permissions = await checkAccountPermissions(finalToken, {
      igUserId: me.user_id,
      username: me.username,
      accountType: me.account_type,
    });

    const verified = {
      user_id: me.user_id,
      username: me.username,
      account_type: me.account_type,
      followers_count: me.followers_count,
      token_kind: me.token_kind ?? "instagram_login",
      never_expires: Boolean(me.never_expires),
      expires_at: me.never_expires
        ? null
        : new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
      encryption: "AES-256-GCM",
      assigned_accounts: me.assigned_accounts ?? [],
    };

    // Test-only mode: return full live verification scorecard without writing to database
    if (body.testOnly) {
      await recordAuditLog(auth.ctx, {
        actor_email: auth.user.email,
        action: "page.token_tested",
        target_type: "page",
        target_id: me.user_id,
        summary: `Live-tested ${me.never_expires ? "Unified Login SUAT" : "Instagram Login token"} for @${me.username} (IG ID ${me.user_id}).`,
        ip_address: ip,
        ok: true,
      });
      return NextResponse.json({
        ok: true,
        testOnly: true,
        verified,
        permissions,
      });
    }

    // 3. Encrypt at rest (AES-256-GCM inside createOrUpsertPage) & save permanently in Neon Postgres
    const issuedAt = new Date();
    const saved = await createOrUpsertPage(auth.ctx, {
      id: body.pageId || undefined,
      city_name: (body.cityName || "").trim() || `@${me.username}`,
      owner_label: body.ownerLabel?.trim() ?? "",
      ig_user_id: me.user_id,
      username: me.username,
      account_type: me.account_type,
      access_token_plaintext: finalToken,
      token_kind: me.never_expires ? "unified_suat" : "instagram_login",
      token_issued_at: issuedAt.toISOString(),
      token_expires_at: verified.expires_at,
      status: "active",
    });

    await insertTokenLog(auth.ctx, {
      page_id: saved.id,
      action: "refresh",
      detail: me.never_expires
        ? `Verified, AES-256-GCM encrypted & stored Unified Login SUAT for @${me.username} (ID ${me.user_id}, ${saved.token_fingerprint ?? "verified"}, never expires).`
        : `Verified, AES-256-GCM encrypted & stored token for @${me.username} (ID ${me.user_id}, ${saved.token_fingerprint ?? "verified"}, ${me.account_type}).`,
    });

    await recordAuditLog(auth.ctx, {
      actor_email: auth.user.email,
      action: "page.token_saved",
      target_type: "page",
      target_id: saved.id,
      summary: `Encrypted (AES-256-GCM) & stored ${saved.city_name} (handler: ${saved.owner_label || "Unassigned"}, @${me.username}, IG ID ${me.user_id}, ${saved.token_fingerprint ?? "verified"}).`,
      ip_address: ip,
      ok: true,
    });

    // 4. Immediately pull live stories, reels, live links, followers & per-reel insights
    //    so this page is merged into Overview, Daily Tracker, Weekly Tracking, Monthly Views & Reels right away!
    let initialSync: PageSyncResult | null = null;
    if (body.autoSync !== false) {
      try {
        initialSync = await syncSinglePage(saved.id, {
          jobName: "initial-sync",
          forceAllSnapshots: true,
          fullHistory: true,
        });
      } catch {
        // Non-fatal: page is still saved & encrypted; hourly sync / Sync Now can retry
      }
    }

    return NextResponse.json({
      ok: true,
      testOnly: false,
      page: saved,
      verified,
      permissions,
      initialSync,
    });
  } catch (err) {
    const message = redactSecrets(
      err instanceof Error
        ? err.message
        : "Failed to verify Instagram access token."
    );
    await recordAuditLog(auth.ctx, {
      actor_email: auth.user.email,
      action: body.testOnly ? "page.token_tested" : "page.token_saved",
      target_type: "page",
      target_id: preferredIgUserId ?? body.pageId ?? null,
      summary: `Token verification failed for ${body.cityName?.trim() || "page"}: ${message}`,
      ip_address: ip,
      ok: false,
    });
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
