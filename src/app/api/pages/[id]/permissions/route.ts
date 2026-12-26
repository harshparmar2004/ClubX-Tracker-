import { NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth/server";
import { isDemoModeEnabled } from "@/lib/db/pool";
import {
  getPageSafeById,
  getPageWithDecryptedToken,
} from "@/lib/db/repository";
import { checkAccountPermissions } from "@/lib/instagram/client";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const safePage = await getPageSafeById(auth.ctx, id);
  if (!safePage) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  if (!safePage.is_connected) {
    return NextResponse.json({
      overallOk: false,
      checkedAt: new Date().toISOString(),
      checks: [
        {
          key: "connection",
          label: "Instagram Account Connection",
          ok: false,
          detail: "No access token stored for this city page.",
          fixHint: "Click Connect to authorize via Instagram Login or paste a validated token.",
        },
      ],
    });
  }

  // Server-side system read of decrypted token ONLY for permission verification (never returned!)
  const record = await getPageWithDecryptedToken(
    { role: "system", userId: auth.user.id },
    id
  );
  if (!record?.accessToken) {
    return NextResponse.json({ error: "Token unavailable" }, { status: 400 });
  }

  const isDemoToken =
    isDemoModeEnabled() && record.accessToken.startsWith("demo_ig_token_");

  const report = await checkAccountPermissions(record.accessToken, {
    isDemoToken,
    username: safePage.username,
    accountType: safePage.account_type,
    igUserId: safePage.ig_user_id,
  });

  return NextResponse.json(report);
}
