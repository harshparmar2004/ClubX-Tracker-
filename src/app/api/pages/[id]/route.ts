import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import { redactSecrets } from "@/lib/crypto";
import {
  deletePage,
  getAppConfigPublic,
  getPageSafeById,
  insertTokenLog,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listStories,
  listSyncLogs,
  listTokenLogs,
  recordAuditLog,
  updatePageFields,
} from "@/lib/db/repository";
import type { DailyStatus, PageStatus } from "@/lib/db/types";
import {
  checkAccountPermissions,
  fetchAndValidateAccount,
} from "@/lib/instagram/client";
import { INSTAGRAM_CONFIG } from "@/lib/instagram/config";
import { computeDayForPage } from "@/lib/jobs/close-day";
import { syncSinglePage, type PageSyncResult } from "@/lib/jobs/sync-hourly";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
import {
  buildDayReelsLookup,
  buildReelsWithMetrics,
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import {
  addDaysToDateKey,
  getCycleWindowForMonth,
  getDaysRemaining,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const page = await getPageSafeById(auth.ctx, id);
  if (!page) {
    return NextResponse.json({ error: "Page not found" }, { status: 404 });
  }

  const config = await getAppConfigPublic(auth.ctx);
  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);

  const url = new URL(request.url);
  const requestedEnd = url.searchParams.get("endDate");
  const weekEndKey =
    requestedEnd &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedEnd) &&
    requestedEnd <= todayKey
      ? requestedEnd
      : todayKey;
  const weekStartKey = addDaysToDateKey(weekEndKey, -6);
  const weekDates = listDateKeysBetween(weekStartKey, weekEndKey);

  const prevWeekEndKey = addDaysToDateKey(weekStartKey, -1);
  const prevWeekStartKey = addDaysToDateKey(prevWeekEndKey, -6);
  const prevWeekDates = listDateKeysBetween(prevWeekStartKey, prevWeekEndKey);

  // Monthly views are always evaluated at the full-month level for the month of this week
  const [weekYear, weekMonth] = weekEndKey.split("-").map(Number);
  const cycle = getCycleWindowForMonth(
    weekYear,
    weekMonth,
    config.month_start_day,
    config.timezone,
    now
  );

  const [stories, reels, dailyRecords, followerSnaps, syncLogs, tokenLogs] =
    await Promise.all([
      listStories(auth.ctx, { pageId: id }),
      listMedia(auth.ctx, { pageId: id }),
      listDailyRecords(auth.ctx, { pageId: id }),
      listFollowerSnapshots(auth.ctx, { pageId: id }),
      listSyncLogs(auth.ctx, { pageId: id, limit: 20 }),
      listTokenLogs(auth.ctx, { pageId: id, limit: 15 }),
    ]);

  const snapshots =
    reels.length > 0
      ? await listMediaSnapshots(auth.ctx, {
          mediaIds: reels.map((r) => r.id),
        })
      : [];

  const today = await computeDayForPage({
    page,
    dateKey: todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    graceHours: config.day_grace_hours,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    isLiveToday: true,
  });

  const resolveStart =
    prevWeekStartKey < cycle.startDateKey ? prevWeekStartKey : cycle.startDateKey;
  const resolveEnd =
    weekEndKey > cycle.endDateKey ? weekEndKey : cycle.endDateKey;
  const resolved = resolveEffectiveDailyRecords({
    pages: [page],
    dailyRecords,
    stories,
    media: reels,
    snapshots,
    startDateKey: resolveStart,
    endDateKey: resolveEnd,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });

  const cycleMetrics = computePageCycleMetrics({
    page,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    dailyRecords: resolved.records,
    reels,
    snapshots,
    cycle,
  });

  const allReelsWithMetrics = buildReelsWithMetrics({
    pages: [page],
    reels,
    snapshots,
    cycle,
  });

  const dayReelsLookup = buildDayReelsLookup({
    reels,
    snapshots,
    timeZone: config.timezone,
  });

  const recordByDate = new Map(resolved.records.map((d) => [d.date, d]));
  const effectiveStoryMin = page.story_min ?? config.default_story_min;
  const effectiveReelMin = page.reel_min ?? config.default_reel_min;

  const buildWeekDay = (dateKey: string) => {
    const isToday = dateKey === todayKey;
    const dayPosts = getPostsForPageDate(dayReelsLookup, id, dateKey);
    const carouselsCount = dayPosts.filter(
      (p) => p.content_kind === "carousel"
    ).length;
    const singlePostsCount = dayPosts.filter(
      (p) => p.content_kind === "post"
    ).length;

    if (isToday) {
      const totalTasks = today.storyMin + today.reelMin;
      const doneTasks =
        Math.min(today.storiesCount, today.storyMin) +
        Math.min(today.reelsCount, today.reelMin);
      const workPct =
        today.status === "incomplete"
          ? null
          : totalTasks > 0
            ? Math.round((doneTasks / totalTasks) * 100)
            : 100;
      return {
        date: dateKey,
        is_today: true,
        status: today.status as DailyStatus,
        stories_count: today.storiesCount,
        story_min: today.storyMin,
        reels_count: today.reelsCount,
        reel_min: today.reelMin,
        posts_count: dayPosts.length,
        carousels_count: carouselsCount,
        single_posts_count: singlePostsCount,
        work_pct: workPct,
        reel_views: today.reelViewsThatDay,
        locked_at: null as string | null,
        reels: getReelsForPageDate(dayReelsLookup, id, dateKey),
        posts: dayPosts,
      };
    }

    const rec = recordByDate.get(dateKey);
    if (!rec) {
      return {
        date: dateKey,
        is_today: false,
        status: "incomplete" as DailyStatus,
        stories_count: 0,
        story_min: effectiveStoryMin,
        reels_count: 0,
        reel_min: effectiveReelMin,
        posts_count: dayPosts.length,
        carousels_count: carouselsCount,
        single_posts_count: singlePostsCount,
        work_pct: null,
        reel_views: null as number | null,
        locked_at: null as string | null,
        reels: getReelsForPageDate(dayReelsLookup, id, dateKey),
        posts: dayPosts,
      };
    }

    const totalTasks = rec.story_min + rec.reel_min;
    const doneTasks =
      Math.min(rec.stories_count, rec.story_min) +
      Math.min(rec.reels_count, rec.reel_min);
    const workPct =
      rec.status === "incomplete"
        ? null
        : totalTasks > 0
          ? Math.round((doneTasks / totalTasks) * 100)
          : 100;
    return {
      date: dateKey,
      is_today: false,
      status: rec.status as DailyStatus,
      stories_count: rec.stories_count,
      story_min: rec.story_min,
      reels_count: rec.reels_count,
      reel_min: rec.reel_min,
      posts_count: dayPosts.length,
      carousels_count: carouselsCount,
      single_posts_count: singlePostsCount,
      work_pct: workPct,
      reel_views: rec.reel_views_that_day,
      locked_at: rec.locked_at,
      reels: getReelsForPageDate(dayReelsLookup, id, dateKey, rec.reel_ids),
      posts: dayPosts,
    };
  };

  const weeklyDays = weekDates.map(buildWeekDay);
  const prevWeeklyDays = prevWeekDates.map(buildWeekDay);

  const summarizeWeek = (days: ReturnType<typeof buildWeekDay>[]) => {
    let daysComplete = 0;
    let daysPartial = 0;
    let daysMissed = 0;
    let daysIncomplete = 0;
    let storiesPosted = 0;
    let storiesTarget = 0;
    let storiesHitDays = 0;
    let reelsPosted = 0;
    let reelsTarget = 0;
    let reelsHitDays = 0;

    for (const d of days) {
      storiesPosted += d.stories_count;
      storiesTarget += d.story_min;
      reelsPosted += d.reels_count;
      reelsTarget += d.reel_min;
      if (d.status === "complete") daysComplete++;
      else if (d.status === "partial") daysPartial++;
      else if (d.status === "missed") daysMissed++;
      else daysIncomplete++;

      if (d.status !== "incomplete") {
        if (d.stories_count >= d.story_min) storiesHitDays++;
        if (d.reels_count >= d.reel_min) reelsHitDays++;
      }
    }

    const countableDays = daysComplete + daysPartial + daysMissed;
    const completionPct =
      countableDays > 0
        ? Math.round((daysComplete / countableDays) * 1000) / 10
        : null;
    const storiesPct =
      storiesTarget > 0
        ? Math.round((storiesPosted / storiesTarget) * 100)
        : 0;
    const reelsPct =
      reelsTarget > 0 ? Math.round((reelsPosted / reelsTarget) * 100) : 0;

    return {
      daysComplete,
      daysPartial,
      daysMissed,
      daysIncomplete,
      countableDays,
      completionPct,
      storiesPosted,
      storiesTarget,
      storiesPct,
      storiesHitDays,
      reelsPosted,
      reelsTarget,
      reelsPct,
      reelsHitDays,
    };
  };

  const currSummary = summarizeWeek(weeklyDays);
  const prevSummary = summarizeWeek(prevWeeklyDays);
  const wowDeltaPct =
    currSummary.completionPct !== null && prevSummary.completionPct !== null
      ? Math.round(
          (currSummary.completionPct - prevSummary.completionPct) * 10
        ) / 10
      : null;

  // Strictly weekly reels & stories inside [weekStartKey, weekEndKey]
  const weeklyReels = allReelsWithMetrics.filter((r) => {
    const dk = toDateKeyInTimezone(new Date(r.posted_at), config.timezone);
    return dk >= weekStartKey && dk <= weekEndKey;
  });

  const reelsWithViewVals = weeklyReels.filter((r) => r.views !== null);
  const weeklyReelViews =
    reelsWithViewVals.length > 0
      ? reelsWithViewVals.reduce((sum, r) => sum + (r.views ?? 0), 0)
      : null;
  const avgViewsPerReel =
    weeklyReelViews !== null && reelsWithViewVals.length > 0
      ? Math.round(weeklyReelViews / reelsWithViewVals.length)
      : null;

  const weeklyStories = stories
    .filter((s) => {
      const dk = toDateKeyInTimezone(new Date(s.posted_at), config.timezone);
      return dk >= weekStartKey && dk <= weekEndKey;
    })
    .sort(
      (a, b) =>
        new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime()
    );

  // Weekly follower delta from snapshots
  const sortedFollowers = [...followerSnaps]
    .filter((f) => f.followers_count !== null)
    .sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  const startSnap =
    [...sortedFollowers]
      .reverse()
      .find(
        (f) =>
          toDateKeyInTimezone(f.captured_at, config.timezone) < weekStartKey
      ) ??
    sortedFollowers.find(
      (f) => toDateKeyInTimezone(f.captured_at, config.timezone) >= weekStartKey
    );
  const endSnap = [...sortedFollowers]
    .reverse()
    .find(
      (f) => toDateKeyInTimezone(f.captured_at, config.timezone) <= weekEndKey
    );
  const weeklyFollowersGained =
    startSnap &&
    endSnap &&
    startSnap.followers_count !== null &&
    endSnap.followers_count !== null
      ? endSnap.followers_count - startSnap.followers_count
      : null;

  return NextResponse.json({
    page: {
      ...page,
      token_days_left: getDaysRemaining(page.token_expires_at, now),
      effective_story_min: effectiveStoryMin,
      effective_reel_min: effectiveReelMin,
    },
    today: {
      date: todayKey,
      ...today,
    },
    week: {
      startDateKey: weekStartKey,
      endDateKey: weekEndKey,
      isCurrentWeek: weekEndKey === todayKey,
      summary: {
        ...currSummary,
        prevCompletionPct: prevSummary.completionPct,
        wowDeltaPct,
        weeklyReelViews,
        avgViewsPerReel,
        weeklyReelsCount: weeklyReels.length,
        weeklyFollowersGained,
      },
      days: weeklyDays,
      reels: weeklyReels,
      stories: weeklyStories,
    },
    monthly: {
      label: cycle.label,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
      totalViews: cycleMetrics.cycleReelViews,
      reelsPublished: cycleMetrics.reelsPublishedInCycle,
      avgViewsPerReel: cycleMetrics.avgViewsPerReel,
      monthlyViewsTarget: cycleMetrics.monthlyViewsTarget,
      targetProgressPct: cycleMetrics.targetProgressPct,
      projectedViews: cycleMetrics.projectedCycleViews,
    },
    cycle: {
      label: cycle.label,
      startDateKey: cycle.startDateKey,
      endDateKey: cycle.endDateKey,
      elapsedDays: cycle.elapsedDays,
      totalDays: cycle.totalDays,
      metrics: cycleMetrics,
    },
    syncLogs,
    tokenLogs,
    todayKey,
    timezone: config.timezone,
    isAdmin: auth.user.role === "admin",
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const ip = getClientIp(request);
  const body = (await request.json().catch(() => ({}))) as {
    city_name?: string;
    owner_label?: string;
    username?: string | null;
    ig_user_id?: string | null;
    access_token?: string;
    auto_sync?: boolean;
    status?: PageStatus;
    story_min?: number | null;
    reel_min?: number | null;
    monthly_views_target?: number | null;
  };

  const cleanHandle =
    body.username !== undefined
      ? body.username === null
        ? null
        : body.username.trim().replace(/^@+/, "") || null
      : undefined;
  const cleanIgUserId =
    body.ig_user_id !== undefined
      ? body.ig_user_id === null
        ? null
        : body.ig_user_id.trim() || null
      : undefined;
  const rawNewToken = (body.access_token || "").trim();

  try {
    // Path A: A new Meta / Instagram access token was provided — live-verify, AES-256-GCM encrypt, save & sync!
    if (rawNewToken) {
      const rl = checkRateLimit({
        key: `edit-token:${auth.user.id}:${ip}`,
        limit: 30,
        windowMs: 5 * 60_000,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          {
            error: `Too many token update attempts. Try again in ${rl.retryAfterSeconds}s.`,
          },
          { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
        );
      }

      const preferredIgUserId = cleanIgUserId || undefined;
      const me = await fetchAndValidateAccount(rawNewToken, {
        preferredIgUserId,
      });

      if (preferredIgUserId && String(me.user_id) !== String(preferredIgUserId)) {
        return NextResponse.json(
          {
            error: `Instagram Account ID mismatch: entered "${preferredIgUserId}", but this token resolved to @${me.username} (ID ${me.user_id}). Leave ID blank to auto-detect or fix the ID.`,
          },
          { status: 400 }
        );
      }

      const permissions = await checkAccountPermissions(rawNewToken, {
        igUserId: me.user_id,
        username: me.username,
        accountType: me.account_type,
      });

      const issuedAt = new Date();
      const expiresAt = me.never_expires
        ? null
        : new Date(
            Date.now() + INSTAGRAM_CONFIG.longLivedDefaultSeconds * 1000
          ).toISOString();

      const updated = await updatePageFields(auth.ctx, id, {
        city_name: body.city_name,
        owner_label: body.owner_label,
        username: cleanHandle || me.username,
        ig_user_id: me.user_id,
        account_type: me.account_type,
        access_token_plaintext: rawNewToken,
        token_issued_at: issuedAt.toISOString(),
        token_expires_at: expiresAt,
        status: "active",
        last_error: null,
        story_min: body.story_min,
        reel_min: body.reel_min,
        monthly_views_target: body.monthly_views_target,
      });

      await insertTokenLog(auth.ctx, {
        page_id: updated.id,
        action: "refresh",
        detail: me.never_expires
          ? `Rotated, verified & AES-256-GCM encrypted Unified Login SUAT via Edit drawer for @${updated.username} (ID ${me.user_id}, ${updated.token_fingerprint ?? "verified"}).`
          : `Rotated, verified & AES-256-GCM encrypted token via Edit drawer for @${updated.username} (ID ${me.user_id}, ${updated.token_fingerprint ?? "verified"}).`,
      });

      await recordAuditLog(auth.ctx, {
        actor_email: auth.user.email,
        action: "page.token_saved",
        target_type: "page",
        target_id: updated.id,
        summary: `Updated ${updated.city_name} & rotated AES-256-GCM token (handler: ${updated.owner_label || "Unassigned"}, @${updated.username || me.username}, ID ${me.user_id}, ${updated.token_fingerprint ?? "verified"}).`,
        ip_address: ip,
        ok: true,
      });

      let initialSync: PageSyncResult | null = null;
      if (body.auto_sync !== false) {
        try {
          initialSync = await syncSinglePage(updated.id, {
            jobName: "token-update-sync",
            forceAllSnapshots: true,
          });
        } catch {
          // Non-fatal: rotated token is safely stored; Sync Now / hourly cron can retry
        }
      }

      return NextResponse.json({
        page: updated,
        tokenRotated: true,
        verified: {
          user_id: me.user_id,
          username: me.username,
          account_type: me.account_type,
          token_kind: me.token_kind ?? "instagram_login",
          never_expires: Boolean(me.never_expires),
          expires_at: expiresAt,
        },
        permissions,
        initialSync,
      });
    }

    // Path B: Metadata-only update (keeps existing encrypted token untouched)
    const updated = await updatePageFields(auth.ctx, id, {
      city_name: body.city_name,
      owner_label: body.owner_label,
      username: cleanHandle,
      ig_user_id: cleanIgUserId,
      status: body.status,
      story_min: body.story_min,
      reel_min: body.reel_min,
      monthly_views_target: body.monthly_views_target,
    });
    await recordAuditLog(auth.ctx, {
      actor_email: auth.user.email,
      action: "page.updated",
      target_type: "page",
      target_id: id,
      summary: `Updated ${updated.city_name} (handler: ${updated.owner_label || "Unassigned"}${updated.username ? `, @${updated.username}` : ""}${updated.ig_user_id ? `, ID ${updated.ig_user_id}` : ""}, status: ${updated.status}).`,
      ip_address: ip,
      ok: true,
    });
    return NextResponse.json({ page: updated, tokenRotated: false });
  } catch (err) {
    const safeMsg = redactSecrets(
      err instanceof Error ? err.message : "Failed to update page"
    );
    if (rawNewToken) {
      await recordAuditLog(auth.ctx, {
        actor_email: auth.user.email,
        action: "page.token_saved",
        target_type: "page",
        target_id: id,
        summary: `Token rotation failed in Edit drawer for page ${id}: ${safeMsg}`,
        ip_address: ip,
        ok: false,
      });
    }
    return NextResponse.json({ error: safeMsg }, { status: 400 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const existing = await getPageSafeById(auth.ctx, id);
  await deletePage(auth.ctx, id);
  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: "page.deleted",
    target_type: "page",
    target_id: id,
    summary: `Removed page ${existing?.city_name ?? id}${existing?.username ? ` (@${existing.username})` : ""} and purged its encrypted token.`,
    ip_address: getClientIp(request),
    ok: true,
  });
  return NextResponse.json({ ok: true });
}
