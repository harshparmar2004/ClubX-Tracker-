import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  getPageWithDecryptedToken,
  updatePageFields,
} from "@/lib/db/repository";
import { fetchAndValidateAccount } from "@/lib/instagram/client";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const record = await getPageWithDecryptedToken(auth.ctx, id);
  if (!record) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }
  if (!record.accessToken) {
    return NextResponse.json(
      { ok: false, error: "No token connected for this page yet." },
      { status: 400 }
    );
  }

  if (isDemoModeEnabled() && record.accessToken.startsWith("demo_ig_token_")) {
    if (record.accessToken.includes("launch.philly")) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "OAuthException (190): Error validating access token: Session has expired. Reconnect via Instagram Login.",
        },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      username: record.page.username,
      user_id: record.page.ig_user_id,
      account_type: record.page.account_type,
      message: `Connected cleanly to @${record.page.username} (${record.page.account_type}).`,
    });
  }

  try {
    const me = await fetchAndValidateAccount(record.accessToken, {
      preferredIgUserId: record.page.ig_user_id ?? undefined,
    });
    await updatePageFields(auth.ctx, id, {
      username: me.username,
      ig_user_id: me.user_id,
      account_type: me.account_type,
      ...(me.never_expires ? { token_expires_at: null } : {}),
      status: "active",
      last_error: null,
    });
    return NextResponse.json({
      ok: true,
      username: me.username,
      user_id: me.user_id,
      account_type: me.account_type,
      message: me.never_expires
        ? `Verified @${me.username} (${me.account_type}) via Unified Login (never-expiring SUAT).`
        : `Verified @${me.username} (${me.account_type}) via graph.instagram.com/me.`,
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Instagram connection test failed";
    await updatePageFields(auth.ctx, id, {
      status: "error",
      last_error: msg,
    });
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}
