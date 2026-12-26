import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { signToken } from "@/lib/crypto";
import { getMetaCredentialsInternal } from "@/lib/db/repository";
import { buildInstagramAuthorizeUrl } from "@/lib/instagram/client";

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    pageId?: string;
    cityName?: string;
    ownerLabel?: string;
  };

  const creds = await getMetaCredentialsInternal(auth.ctx);
  if (!creds.metaAppId || !creds.metaAppSecret) {
    return NextResponse.json(
      {
        error:
          "Configure your Meta App ID and Meta App Secret in Settings > Meta App before starting Instagram Login OAuth.",
      },
      { status: 400 }
    );
  }

  const state = signToken(
    {
      adminUserId: auth.user.id,
      pageId: body.pageId || null,
      cityName: (body.cityName || "").trim(),
      ownerLabel: (body.ownerLabel || "").trim(),
    },
    900 // 15 min TTL
  );

  const authorizeUrl = buildInstagramAuthorizeUrl({
    clientId: creds.metaAppId,
    redirectUri: creds.redirectUri,
    state,
  });

  return NextResponse.json({ authorizeUrl });
}
