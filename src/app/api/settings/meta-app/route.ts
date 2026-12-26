import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  getMetaCredentialsInternal,
  recordAuditLog,
  updateAppConfig,
} from "@/lib/db/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const config = await getAppConfigPublic(auth.ctx);
  return NextResponse.json({
    config,
    isAdmin: auth.user.role === "admin",
  });
}

export async function PUT(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    meta_app_id?: string | null;
    meta_app_secret?: string;
    redirect_uri?: string;
  };

  const patch: Parameters<typeof updateAppConfig>[1] = {};
  if (body.meta_app_id !== undefined) {
    patch.meta_app_id = body.meta_app_id?.trim() || null;
  }
  const secretUpdated =
    body.meta_app_secret !== undefined && body.meta_app_secret.trim() !== "";
  if (secretUpdated) {
    patch.meta_app_secret_plaintext = body.meta_app_secret!.trim();
  }
  if (body.redirect_uri !== undefined && body.redirect_uri.trim() !== "") {
    patch.redirect_uri = body.redirect_uri.trim();
  }

  const updated = await updateAppConfig(auth.ctx, patch);
  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "settings.meta_app_updated",
    target_type: "app_config",
    target_id: "1",
    summary: `Updated Meta App config (App ID: ${updated.meta_app_id || "unset"}${secretUpdated ? ", rotated AES-256-GCM App Secret" : ""}).`,
    ip_address: getClientIp(request),
    ok: true,
  });
  return NextResponse.json({ config: updated });
}

/** Admin-only on-demand reveal of the stored Meta App Secret */
export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const ip = getClientIp(request);
  const rl = checkRateLimit({
    key: `meta-secret-reveal:${auth.user.id}:${ip}`,
    limit: 10,
    windowMs: 5 * 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit reached. Try again in ${rl.retryAfterSeconds}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const url = new URL(request.url);
  if (url.searchParams.get("action") !== "reveal") {
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  }

  const creds = await getMetaCredentialsInternal(auth.ctx);
  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "settings.meta_secret_revealed",
    target_type: "app_config",
    target_id: "1",
    summary: "Super Admin revealed the encrypted Meta App Secret.",
    ip_address: ip,
    ok: true,
  });
  return NextResponse.json({ meta_app_secret: creds.metaAppSecret ?? "" });
}
