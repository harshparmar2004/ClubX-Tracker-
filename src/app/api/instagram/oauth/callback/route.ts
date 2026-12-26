import { NextResponse } from "next/server";
import { verifySignedToken } from "@/lib/crypto";
import {
  createOrUpsertPage,
  getMetaCredentialsInternal,
  insertTokenLog,
  type AccessContext,
} from "@/lib/db/repository";
import {
  exchangeCodeForShortLivedToken,
  exchangeForLongLivedToken,
  fetchAndValidateAccount,
} from "@/lib/instagram/client";

const SYSTEM_CTX: AccessContext = { role: "system", userId: null };

function redirectToSettings(
  request: Request,
  params: Record<string, string>
) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
  const target = new URL("/settings", baseUrl);
  target.searchParams.set("tab", "accounts");
  for (const [k, v] of Object.entries(params)) {
    target.searchParams.set(k, v);
  }
  return NextResponse.redirect(target);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  const errorParam =
    url.searchParams.get("error_description") ||
    url.searchParams.get("error_reason") ||
    url.searchParams.get("error");

  if (errorParam) {
    return redirectToSettings(request, {
      oauth_status: "error",
      oauth_message: `Instagram authorization canceled or denied: ${errorParam}`,
    });
  }

  if (!code || !stateParam) {
    return redirectToSettings(request, {
      oauth_status: "error",
      oauth_message: "Missing authorization code or OAuth state parameter.",
    });
  }

  const state = verifySignedToken<{
    adminUserId: string;
    pageId: string | null;
    cityName: string;
    ownerLabel: string;
  }>(stateParam);

  if (!state) {
    return redirectToSettings(request, {
      oauth_status: "error",
      oauth_message: "Invalid or expired OAuth state. Please try connecting again.",
    });
  }

  try {
    const creds = await getMetaCredentialsInternal(SYSTEM_CTX);
    if (!creds.metaAppId || !creds.metaAppSecret) {
      throw new Error("Meta App credentials are not configured.");
    }

    // 1. Exchange code for short-lived token (1h)
    const shortToken = await exchangeCodeForShortLivedToken({
      clientId: creds.metaAppId,
      clientSecret: creds.metaAppSecret,
      redirectUri: creds.redirectUri,
      code,
    });

    // 2. Exchange short-lived token for long-lived token (60 days)
    const longToken = await exchangeForLongLivedToken({
      clientSecret: creds.metaAppSecret,
      shortLivedToken: shortToken.access_token,
    });

    // 3. Identify account via /me and reject non-Business/Creator accounts
    const me = await fetchAndValidateAccount(longToken.access_token);

    const issuedAt = new Date();
    const expiresAt = new Date(
      issuedAt.getTime() + longToken.expires_in * 1000
    );

    const saved = await createOrUpsertPage(SYSTEM_CTX, {
      id: state.pageId || undefined,
      city_name: state.cityName || `@${me.username}`,
      owner_label: state.ownerLabel || undefined,
      ig_user_id: me.user_id,
      username: me.username,
      account_type: me.account_type,
      access_token_plaintext: longToken.access_token,
      token_issued_at: issuedAt.toISOString(),
      token_expires_at: expiresAt.toISOString(),
      status: "active",
    });

    await insertTokenLog(SYSTEM_CTX, {
      page_id: saved.id,
      action: "refresh",
      detail: `Connected @${me.username} (${me.account_type}) via Instagram Login OAuth (60-day token).`,
    });

    return redirectToSettings(request, {
      oauth_status: "success",
      oauth_message: `Connected ${saved.city_name} (@${me.username}, ${me.account_type}). Token valid for ~${Math.round(longToken.expires_in / 86400)} days.`,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to complete Instagram Login";
    return redirectToSettings(request, {
      oauth_status: "error",
      oauth_message: message,
    });
  }
}
