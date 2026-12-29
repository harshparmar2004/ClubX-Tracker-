import { NextResponse } from "next/server";
import {
  getAppConfigPublic,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listMonthlySnapshots,
  listPagesSafe,
  listStories,
} from "@/lib/db/repository";
import { computeDayForPage } from "@/lib/jobs/close-day";
import {
  buildDayReelsLookup,
  buildLatestSnapshotMap,
  computePageCycleMetrics,
  getPostsForPageDate,
  getReelsForPageDate,
} from "@/lib/metrics/analytics";
import { resolveEffectiveDailyRecords } from "@/lib/metrics/daily-resolver";
import {
  computeDailyWorkPercent,
  computeMonthlyLevel,
} from "@/lib/metrics/levels";
import { classifyContentKind, isTrackableFeedMedia } from "@/lib/metrics/media";
import {
  getActiveCycleWindow,
  getCycleWindowForMonth,
  getDayComplianceWindowUtc,
  getDayWindowUtc,
  listDateKeysBetween,
  toDateKeyInTimezone,
} from "@/lib/metrics/timezone";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

const SYSTEM_CTX = { role: "system" as const, userId: null };

/**
 * Strictly read-only, sanitized public Monthly History, Calendar & Activity Logs endpoint
 * for the Company Transparency Board.
 * Exposes ONLY non-sensitive monthly metrics, calendar day statuses, and public Instagram links.
 * NEVER returns Meta tokens, IG user IDs, secrets, admin emails, or internal error traces.
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = checkRateLimit({
    key: `public_board_history:${ip}`,
    limit: 80,
    windowMs: 60_000,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again in a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  const url = new URL(request.url);
  const detailPageKey = url.searchParams.get("detailPageKey");
  const detailDate = url.searchParams.get("detailDate");

  // ---------------------------------------------------------------------------
  // 1. Optional Read-Only Day Inspection Detail (click any colored calendar cell)
  // ---------------------------------------------------------------------------
  if (detailPageKey && detailDate && /^\d{4}-\d{2}-\d{2}$/.test(detailDate)) {
    const pages = await listPagesSafe(SYSTEM_CTX);
    const matchedPage = pages.find((p) => p.id === detailPageKey);
    if (!matchedPage) {
      return NextResponse.json(
        { error: "Page not found" },
        { status: 404 }
      );
    }

    const config = await getAppConfigPublic(SYSTEM_CTX);
    const { start, end } = getDayWindowUtc(detailDate, config.timezone);
    const [stories, allDayMedia] = await Promise.all([
      listStories(SYSTEM_CTX, {
        pageId: matchedPage.id,
        sinceIso: start.toISOString(),
        untilIso: end.toISOString(),
      }),
      listMedia(SYSTEM_CTX, {
        pageId: matchedPage.id,
        sinceIso: start.toISOString(),
        untilIso: end.toISOString(),
      }),
    ]);

    const trackable = allDayMedia.filter(isTrackableFeedMedia);
    const snaps =
      trackable.length > 0
        ? await listMediaSnapshots(SYSTEM_CTX, {
            mediaIds: trackable.map((m) => m.id),
          })
        : [];
    const latest = buildLatestSnapshotMap(snaps);

    const sanitizeMedia = (m: (typeof trackable)[number]) => ({
      id: m.id,
      content_kind: classifyContentKind(m),
      posted_at: m.posted_at,
      permalink: m.permalink,
      caption: m.caption,
      views: latest.get(m.id)?.views ?? null,
      reach: latest.get(m.id)?.reach ?? null,
      likes: latest.get(m.id)?.likes ?? null,
      comments: latest.get(m.id)?.comments ?? null,
    });

    const enriched = trackable
      .map(sanitizeMedia)
      .sort(
        (a, b) =>
          new Date(b.posted_at).getTime() - new Date(a.posted_at).getTime()
      );

    return NextResponse.json(
      {
        dateKey: detailDate,
        timezone: config.timezone,
        reels: enriched.filter((m) => m.content_kind === "reel"),
        posts: enriched.filter((m) => m.content_kind !== "reel"),
        stories: [...stories]
          .sort(
            (a, b) =>
              new Date(a.posted_at).getTime() - new Date(b.posted_at).getTime()
          )
          .map((s, idx) => ({
            index: idx + 1,
            posted_at: s.posted_at,
          })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Full Monthly History: Calendar Dates + Summary Leaderboard + Daily Logs
  // ---------------------------------------------------------------------------
  const [
    config,
    pages,
    allDailyRecords,
    allStories,
    allMedia,
    allSnapshots,
    followerSnapshots,
    allMonthlySnapshots,
  ] = await Promise.all([
    getAppConfigPublic(SYSTEM_CTX),
    listPagesSafe(SYSTEM_CTX),
    listDailyRecords(SYSTEM_CTX),
    listStories(SYSTEM_CTX),
    listMedia(SYSTEM_CTX),
    listMediaSnapshots(SYSTEM_CTX),
    listFollowerSnapshots(SYSTEM_CTX),
    listMonthlySnapshots(SYSTEM_CTX),
  ]);

  const now = new Date();
  const todayKey = toDateKeyInTimezone(now, config.timezone);
  const activeCycle = getActiveCycleWindow(
    config.month_start_day,
    config.timezone,
    now
  );

  const rawYear = Number(url.searchParams.get("year") || activeCycle.year);
  const rawMonth = Number(url.searchParams.get("month") || activeCycle.month);
  const year =
    Number.isFinite(rawYear) && rawYear >= 2020 && rawYear <= 2035
      ? Math.round(rawYear)
      : activeCycle.year;
  const month =
    Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12
      ? Math.round(rawMonth)
      : activeCycle.month;

  const cycle = getCycleWindowForMonth(
    year,
    month,
    config.month_start_day,
    config.timezone,
    now
  );
  const calendarDates = listDateKeysBetween(
    cycle.startDateKey,
    cycle.endDateKey
  );

  const availableYearsSet = new Set<number>([
    activeCycle.year - 1,
    activeCycle.year,
    activeCycle.year + 1,
  ]);
  for (const ms of allMonthlySnapshots) availableYearsSet.add(ms.year);
  const availableYears = Array.from(availableYearsSet).sort((a, b) => b - a);

  const lockedMap = new Map(
    allMonthlySnapshots.map((ms) => [
      `${ms.page_id}:${ms.year}-${ms.month}`,
      ms,
    ])
  );

  const startMs = cycle.startUtc.getTime();
  const endMs = cycle.endUtc.getTime();

  const storiesCountByPage = new Map<string, number>();
  for (const s of allStories) {
    const t = new Date(s.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      storiesCountByPage.set(
        s.page_id,
        (storiesCountByPage.get(s.page_id) ?? 0) + 1
      );
    }
  }

  const reelsCountByPage = new Map<string, number>();
  const carouselsCountByPage = new Map<string, number>();
  const singlePostsCountByPage = new Map<string, number>();
  for (const m of allMedia) {
    if (!isTrackableFeedMedia(m)) continue;
    const t = new Date(m.posted_at).getTime();
    if (t >= startMs && t < endMs) {
      const kind = classifyContentKind(m);
      if (kind === "reel") {
        reelsCountByPage.set(
          m.page_id,
          (reelsCountByPage.get(m.page_id) ?? 0) + 1
        );
      } else if (kind === "carousel") {
        carouselsCountByPage.set(
          m.page_id,
          (carouselsCountByPage.get(m.page_id) ?? 0) + 1
        );
      } else {
        singlePostsCountByPage.set(
          m.page_id,
          (singlePostsCountByPage.get(m.page_id) ?? 0) + 1
        );
      }
    }
  }

  const followersByPage = new Map<string, typeof followerSnapshots>();
  for (const fs of followerSnapshots) {
    const arr = followersByPage.get(fs.page_id) ?? [];
    arr.push(fs);
    followersByPage.set(fs.page_id, arr);
  }
  for (const arr of followersByPage.values()) {
    arr.sort(
      (a, b) =>
        new Date(a.captured_at).getTime() - new Date(b.captured_at).getTime()
    );
  }

  const resolved = resolveEffectiveDailyRecords({
    pages,
    dailyRecords: allDailyRecords,
    stories: allStories,
    media: allMedia,
    snapshots: allSnapshots,
    startDateKey: cycle.startDateKey,
    endDateKey: cycle.endDateKey,
    todayKey,
    timeZone: config.timezone,
    dailyCutoffHour: config.daily_cutoff_hour,
    hardDeadlineTime: config.manager_review_time,
    defaultStoryMin: config.default_story_min,
    defaultReelMin: config.default_reel_min,
    defaultPostMin: config.default_post_min,
  });
  const effectiveDailyRecords = resolved.records;

  const rawLeaderboard = pages.map((page) => {
    const locked = lockedMap.get(`${page.id}:${year}-${month}`) ?? null;
    const cm = computePageCycleMetrics({
      page,
      defaultStoryMin: config.default_story_min,
      defaultReelMin: config.default_reel_min,
      defaultPostMin: config.default_post_min,
      dailyRecords: effectiveDailyRecords,
      reels: allMedia,
      snapshots: allSnapshots,
      cycle,
    });

    const rawStories = Math.max(
      cm.totalStories,
      storiesCountByPage.get(page.id) ?? 0
    );
    const rawReels = Math.max(
      cm.totalReels,
      reelsCountByPage.get(page.id) ?? 0
    );
    const hasLiveMediaInMonth =
      rawReels > 0 || rawStories > 0 || cm.countableDays > 0 || cm.daysIncomplete > 0;
    const useLocked = Boolean(locked && !hasLiveMediaInMonth);

    const storiesShared = useLocked ? locked!.stories_published : rawStories;
    const reelsPublished = useLocked ? locked!.reels_published : rawReels;
    const carouselsPublished = carouselsCountByPage.get(page.id) ?? 0;
    const singlePostsPublished = singlePostsCountByPage.get(page.id) ?? 0;
    const postsPublished = carouselsPublished + singlePostsPublished;

    const completeDays = useLocked ? locked!.days_complete : cm.daysComplete;
    const partialDays = useLocked ? locked!.days_partial : cm.daysPartial;
    const missedDays = useLocked ? locked!.days_missed : cm.daysMissed;
    const incompleteDays = useLocked
      ? locked!.days_incomplete
      : cm.daysIncomplete;
    const countableDays = useLocked
      ? locked!.days_complete + locked!.days_partial + locked!.days_missed
      : cm.countableDays;
    const complianceRate = useLocked ? locked!.completion_pct : cm.completionPct;
    const monthlyViews = useLocked
      ? locked!.month_end_reel_views
      : cm.cycleReelViews;

    let followersGained: number | null = useLocked
      ? locked!.followers_gained
      : null;
    if (!useLocked) {
      const snaps = (followersByPage.get(page.id) ?? []).filter((s) => {
        const t = new Date(s.captured_at).getTime();
        return t >= startMs && t < endMs && s.followers_count !== null;
      });
      if (snaps.length >= 2) {
        const firstVal = snaps[0].followers_count;
        const lastVal = snaps[snaps.length - 1].followers_count;
        if (firstVal !== null && lastVal !== null) {
          followersGained = lastVal - firstVal;
        }
      } else if (locked?.followers_gained !== undefined) {
        followersGained = locked.followers_gained;
      }
    }

    const level = computeMonthlyLevel({ complianceRate, countableDays });

    return {
      page_key: page.id,
      city_name: page.city_name,
      owner_label: page.owner_label || "Unassigned",
      username: page.username,
      complete_days: completeDays,
      partial_days: partialDays,
      missed_days: missedDays,
      incomplete_days: incompleteDays,
      countable_days: countableDays,
      compliance_rate: complianceRate,
      stories_shared: storiesShared,
      reels_published: reelsPublished,
      carousels_published: carouselsPublished,
      single_posts_published: singlePostsPublished,
      posts_published: postsPublished,
      monthly_views: monthlyViews,
      followers_gained: followersGained,
      level,
    };
  });

  const leaderboard = [...rawLeaderboard]
    .sort((a, b) => {
      const ca = a.compliance_rate ?? -1;
      const cb = b.compliance_rate ?? -1;
      if (cb !== ca) return cb - ca;
      if (b.complete_days !== a.complete_days)
        return b.complete_days - a.complete_days;
      const va = a.monthly_views ?? -1;
      const vb = b.monthly_views ?? -1;
      if (vb !== va) return vb - va;
      const volDiff =
        b.reels_published +
        b.stories_shared -
        (a.reels_published + a.stories_shared);
      if (volDiff !== 0) return volDiff;
      return a.city_name.localeCompare(b.city_name);
    })
    .map((row, idx) => ({
      rank: idx + 1,
      ...row,
    }));

  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const dayReelsLookup = buildDayReelsLookup({
    reels: allMedia,
    snapshots: allSnapshots,
    timeZone: config.timezone,
  });

  const monthRecords = effectiveDailyRecords.filter(
    (r) =>
      r.date >= cycle.startDateKey &&
      r.date <= cycle.endDateKey &&
      r.date <= todayKey &&
      pageMap.has(r.page_id)
  );
  const existingKeys = new Set(monthRecords.map((r) => `${r.page_id}:${r.date}`));

  // Build daily logs from locked/stored daily_records
  const baseLogs = monthRecords.map((r) => {
    const page = pageMap.get(r.page_id)!;
    const dayReels = getReelsForPageDate(
      dayReelsLookup,
      r.page_id,
      r.date,
      r.reel_ids
    );
    const dayPosts = getPostsForPageDate(dayReelsLookup, r.page_id, r.date);
    const contentLinks = [...dayReels, ...dayPosts]
      .filter((item) => Boolean(item.permalink))
      .map((item) => ({
        id: item.id,
        permalink: item.permalink,
        content_kind: item.content_kind,
        posted_at: item.posted_at,
        views: item.views,
      }));

    return {
      id: `${r.page_id}:${r.date}`,
      date: r.date,
      page_key: page.id,
      city_name: page.city_name,
      owner_label: page.owner_label || "Unassigned",
      username: page.username,
      stories_count: r.stories_count,
      story_min: r.story_min,
      reels_count: r.reels_count,
      reel_min: r.reel_min,
      posts_count: dayPosts.length,
      status: r.status,
      daily_work_pct: computeDailyWorkPercent({
        storiesCount: r.stories_count,
        storyMin: r.story_min,
        reelsCount: r.reels_count,
        reelMin: r.reel_min,
      }),
      content_links: contentLinks,
    };
  });

  // If viewing the active month and todayKey isn't locked yet, include today's live activity
  // when at least 1 story/reel/post was posted so today's calendar cell is immediately clickable.
  const isCurrentMonth =
    todayKey >= cycle.startDateKey && todayKey <= cycle.endDateKey;
  if (isCurrentMonth) {
    const { cutoff: dayCutoffUtc } = getDayComplianceWindowUtc(
      todayKey,
      config.timezone,
      config.daily_cutoff_hour,
      config.manager_review_time
    );
    const cutoffPassed = now.getTime() >= dayCutoffUtc.getTime();
    for (const page of pages) {
      if (existingKeys.has(`${page.id}:${todayKey}`)) continue;
      const computed = await computeDayForPage({
        page,
        dateKey: todayKey,
        timeZone: config.timezone,
        dailyCutoffHour: config.daily_cutoff_hour,
        hardDeadlineTime: config.manager_review_time,
        graceHours: config.day_grace_hours,
        defaultStoryMin: config.default_story_min,
        defaultReelMin: config.default_reel_min,
        defaultPostMin: config.default_post_min,
        isLiveToday: !cutoffPassed,
      });
      if (
        computed.storiesCount > 0 ||
        computed.reelsCount > 0 ||
        computed.postsCount > 0 ||
        cutoffPassed
      ) {
        const dayReels = getReelsForPageDate(dayReelsLookup, page.id, todayKey);
        const dayPosts = getPostsForPageDate(dayReelsLookup, page.id, todayKey);
        const contentLinks = [...dayReels, ...dayPosts]
          .filter((item) => Boolean(item.permalink))
          .map((item) => ({
            id: item.id,
            permalink: item.permalink,
            content_kind: item.content_kind,
            posted_at: item.posted_at,
            views: item.views,
          }));
        baseLogs.push({
          id: `${page.id}:${todayKey}`,
          date: todayKey,
          page_key: page.id,
          city_name: page.city_name,
          owner_label: page.owner_label || "Unassigned",
          username: page.username,
          stories_count: computed.storiesCount,
          story_min: computed.storyMin,
          reels_count: computed.reelsCount,
          reel_min: computed.reelMin,
          posts_count: dayPosts.length,
          status: computed.status,
          daily_work_pct: computeDailyWorkPercent({
            storiesCount: computed.storiesCount,
            storyMin: computed.storyMin,
            reelsCount: computed.reelsCount,
            reelMin: computed.reelMin,
          }),
          content_links: contentLinks,
        });
      }
    }
  }

  const logs = baseLogs.sort((a, b) => {
    if (b.date !== a.date) return b.date.localeCompare(a.date);
    return a.city_name.localeCompare(b.city_name);
  });

  const totalCompleteDays = leaderboard.reduce((s, r) => s + r.complete_days, 0);
  const totalCountableDays = leaderboard.reduce(
    (s, r) => s + r.countable_days,
    0
  );
  const fleetCompliancePct =
    totalCountableDays > 0
      ? Math.round((totalCompleteDays / totalCountableDays) * 1000) / 10
      : null;

  let totalViews = 0;
  let hasViews = false;
  for (const r of leaderboard) {
    if (r.monthly_views !== null) {
      totalViews += r.monthly_views;
      hasViews = true;
    }
  }

  return NextResponse.json(
    {
      todayKey,
      timezone: config.timezone,
      cycle: {
        label: cycle.label,
        year,
        month,
        startDateKey: cycle.startDateKey,
        endDateKey: cycle.endDateKey,
        elapsedDays: cycle.elapsedDays,
        totalDays: cycle.totalDays,
      },
      calendarDates,
      availableYears,
      summary: {
        totalPages: leaderboard.length,
        fleetCompliancePct,
        totalCompleteDays,
        totalCountableDays,
        totalStories: leaderboard.reduce((s, r) => s + r.stories_shared, 0),
        totalReels: leaderboard.reduce((s, r) => s + r.reels_published, 0),
        totalPosts: leaderboard.reduce((s, r) => s + r.posts_published, 0),
        totalViews: hasViews ? totalViews : null,
        championsCount: leaderboard.filter((r) => r.level.level >= 3).length,
      },
      leaderboard,
      logs,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
