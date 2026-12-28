import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import {
  getAppConfigPublic,
  listPagesSafe,
  recordAuditLog,
  updateAppConfig,
  updatePageFields,
} from "@/lib/db/repository";
import { getClientIp } from "@/lib/security/rate-limit";

export async function GET() {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const [config, pages] = await Promise.all([
    getAppConfigPublic(auth.ctx),
    listPagesSafe(auth.ctx),
  ]);

  return NextResponse.json({
    config,
    pages,
    isAdmin: auth.user.role === "admin",
  });
}

export async function PUT(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    timezone?: string;
    daily_cutoff_hour?: number;
    manager_review_time?: string;
    day_grace_hours?: number;
    month_start_day?: number;
    default_story_min?: number;
    default_reel_min?: number;
    default_post_min?: number;
    sync_frequency_minutes?: number;
    page_overrides?: Array<{
      id: string;
      story_min: number | null;
      reel_min: number | null;
      post_min?: number | null;
      monthly_views_target: number | null;
    }>;
  };

  // Validate timezone if provided
  if (body.timezone) {
    try {
      Intl.DateTimeFormat("en-US", { timeZone: body.timezone });
    } catch {
      return NextResponse.json(
        { error: `Invalid IANA timezone: "${body.timezone}"` },
        { status: 400 }
      );
    }
  }

  const validReviewTime =
    body.manager_review_time && /^\d{2}:\d{2}$/.test(body.manager_review_time)
      ? body.manager_review_time
      : undefined;

  const config = await updateAppConfig(auth.ctx, {
    timezone: body.timezone,
    daily_cutoff_hour:
      body.daily_cutoff_hour !== undefined
        ? Math.max(1, Math.min(24, Math.round(body.daily_cutoff_hour)))
        : undefined,
    manager_review_time: validReviewTime,
    day_grace_hours:
      body.day_grace_hours !== undefined
        ? Math.max(0, Math.min(12, Math.round(body.day_grace_hours)))
        : undefined,
    month_start_day:
      body.month_start_day !== undefined
        ? Math.max(1, Math.min(28, Math.round(body.month_start_day)))
        : undefined,
    default_story_min:
      body.default_story_min !== undefined
        ? Math.max(0, Math.round(body.default_story_min))
        : undefined,
    default_reel_min:
      body.default_reel_min !== undefined
        ? Math.max(0, Math.round(body.default_reel_min))
        : undefined,
    default_post_min:
      body.default_post_min !== undefined
        ? Math.max(0, Math.round(body.default_post_min))
        : undefined,
    sync_frequency_minutes:
      body.sync_frequency_minutes !== undefined
        ? Math.max(15, Math.min(1440, Math.round(body.sync_frequency_minutes)))
        : undefined,
  });

  if (Array.isArray(body.page_overrides)) {
    for (const ov of body.page_overrides) {
      await updatePageFields(auth.ctx, ov.id, {
        story_min:
          ov.story_min === null || ov.story_min === undefined
            ? null
            : Math.max(0, Math.round(ov.story_min)),
        reel_min:
          ov.reel_min === null || ov.reel_min === undefined
            ? null
            : Math.max(0, Math.round(ov.reel_min)),
        post_min:
          ov.post_min === undefined
            ? undefined
            : ov.post_min === null
              ? null
              : Math.max(0, Math.round(ov.post_min)),
        monthly_views_target:
          ov.monthly_views_target === null ||
          ov.monthly_views_target === undefined ||
          ov.monthly_views_target <= 0
            ? null
            : Math.round(ov.monthly_views_target),
      });
    }
  }

  const pages = await listPagesSafe(auth.ctx);
  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "settings.sync_rules_updated",
    target_type: "app_config",
    target_id: "1",
    summary: `Updated Sync Rules: ${config.timezone}, cutoff ${config.daily_cutoff_hour}:00, manager check ${config.manager_review_time}, ${config.default_story_min} stories + ${config.default_reel_min} reels/day.`,
    ip_address: getClientIp(request),
    ok: true,
  });
  return NextResponse.json({ config, pages });
}
