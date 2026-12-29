import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/lib/crypto";
import { getPool, hasDatabaseUrl } from "../src/lib/db/pool";
import {
  createOrUpsertPage,
  deletePage,
  getAppConfigPublic,
  getPageWithDecryptedToken,
  getProfileAuthByEmail,
  insertFollowerSnapshot,
  insertMediaSnapshot,
  inviteTeamMember,
  listDailyRecords,
  listFollowerSnapshots,
  listMedia,
  listMediaSnapshots,
  listMonthlySnapshots,
  listPagesSafe,
  listStories,
  recordAuditLog,
  removeProfile,
  saveDailyRecord,
  saveMonthlySnapshot,
  upsertMediaItems,
  upsertStories,
} from "../src/lib/db/repository";

const ADMIN_CTX = { role: "admin" as const, userId: "neon-test-admin" };
const VIEWER_CTX = { role: "viewer" as const, userId: "neon-test-viewer" };
const SYSTEM_CTX = { role: "system" as const, userId: null };

async function runLiveNeonIntegrationTest() {
  assert.ok(hasDatabaseUrl(), "DATABASE_URL must be set to test Neon Postgres");
  const pool = getPool();
  let testPageId: string | null = null;
  let testAdminId: string | null = null;

  try {
    console.log("1. Testing app_config (admin + viewer SECURITY DEFINER)...");
    const adminCfg = await getAppConfigPublic(ADMIN_CTX);
    const viewerCfg = await getAppConfigPublic(VIEWER_CTX);
    assert.equal(adminCfg.timezone, "Asia/Kolkata");
    assert.equal(adminCfg.daily_cutoff_hour, 22);
    assert.equal(adminCfg.day_grace_hours, 0);
    assert.equal(adminCfg.default_story_min, 15);
    assert.equal(adminCfg.default_reel_min, 2);
    assert.equal(adminCfg.default_post_min, 0);
    assert.equal(viewerCfg.timezone, "Asia/Kolkata");
    console.log("   PASS: app_config IST defaults & safe viewer function verified.");

    console.log("2. Testing AES-256-GCM page token encryption & RLS isolation...");
    const fakeToken = "IGAA_SMOKE_TEST_TOKEN_9876543210_ABCDEF";
    const page = await createOrUpsertPage(ADMIN_CTX, {
      city_name: "__Neon_Smoke_Test_City__",
      owner_label: "Test Handler",
      ig_user_id: "99999999999999901",
      username: "neon_smoke_test",
      account_type: "BUSINESS",
      access_token_plaintext: fakeToken,
      status: "active",
    });
    testPageId = page.id;
    assert.equal(page.is_connected, true);
    assert.ok(page.token_fingerprint?.startsWith("sha256:"));

    // Verify raw column in Postgres is AES-256-GCM ciphertext (never plaintext)
    const rawRes = await pool.query<{ encrypted_token: string }>(
      "SELECT encrypted_token FROM pages WHERE id = $1",
      [page.id]
    );
    assert.ok(
      rawRes.rows[0]?.encrypted_token.startsWith("enc:v1:"),
      "Token must be encrypted with enc:v1: AES-256-GCM at rest"
    );
    assert.ok(!rawRes.rows[0]?.encrypted_token.includes(fakeToken));

    // Verify viewer can read safe pages (via get_pages_safe) but CANNOT decrypt token
    const safePages = await listPagesSafe(VIEWER_CTX);
    const matchedSafe = safePages.find((p) => p.id === page.id);
    assert.ok(matchedSafe);
    assert.equal(matchedSafe.is_connected, true);
    assert.equal("encrypted_token" in matchedSafe, false);

    await assert.rejects(
      () => getPageWithDecryptedToken(VIEWER_CTX, page.id),
      /Forbidden/
    );

    const decrypted = await getPageWithDecryptedToken(ADMIN_CTX, page.id);
    assert.equal(decrypted?.accessToken, fakeToken);
    console.log("   PASS: AES-256-GCM encryption at rest & viewer isolation verified.");

    console.log("3. Testing stories, multi-format media (Reel/Carousel/Post) & bucketed snapshots...");
    const nowIso = new Date().toISOString();
    const sCount = await upsertStories(SYSTEM_CTX, [
      { id: "test_story_1", page_id: page.id, posted_at: nowIso, permalink: "https://instagram.com/stories/test/1" },
      { id: "test_story_2", page_id: page.id, posted_at: nowIso, permalink: "https://instagram.com/stories/test/2" },
    ]);
    assert.equal(sCount, 2);
    const stories = await listStories(VIEWER_CTX, { pageId: page.id });
    assert.equal(stories.length, 2);

    await upsertMediaItems(SYSTEM_CTX, [
      { id: "test_reel_1", page_id: page.id, media_product_type: "REELS", media_type: "VIDEO", posted_at: nowIso, permalink: "https://instagram.com/reel/test1", caption: "Reel" },
      { id: "test_car_1", page_id: page.id, media_product_type: "FEED", media_type: "CAROUSEL_ALBUM", posted_at: nowIso, permalink: "https://instagram.com/p/test2", caption: "Carousel" },
      { id: "test_post_1", page_id: page.id, media_product_type: "FEED", media_type: "IMAGE", posted_at: nowIso, permalink: "https://instagram.com/p/test3", caption: "Photo" },
    ]);
    const mediaRows = await listMedia(VIEWER_CTX, { pageId: page.id });
    assert.equal(mediaRows.length, 3);
    assert.equal(mediaRows.find((m) => m.id === "test_car_1")?.media_type, "CAROUSEL_ALBUM");

    await insertMediaSnapshot(SYSTEM_CTX, {
      media_id: "test_reel_1",
      snapshot_bucket: "d:2026-12-29",
      views: 1500,
      reach: null,
      likes: 80,
      comments: 4,
      shares: 10,
      saved: 20,
    });
    await insertMediaSnapshot(SYSTEM_CTX, {
      media_id: "test_reel_1",
      snapshot_bucket: "d:2026-12-29",
      views: 2250,
      reach: 1900,
      likes: 110,
      comments: 6,
      shares: 15,
      saved: 30,
    });
    const snaps = await listMediaSnapshots(VIEWER_CTX, { mediaIds: ["test_reel_1"] });
    assert.equal(snaps.length, 1, "Same snapshot_bucket must upsert in place");
    assert.equal(snaps[0].views, 2250);
    assert.equal(snaps[0].reach, 1900);
    console.log("   PASS: Stories, Reels/Carousels/Posts & snapshot_bucket upsert verified.");

    console.log("4. Testing follower snapshots...");
    await insertFollowerSnapshot(SYSTEM_CTX, {
      page_id: page.id,
      followers_count: 14250,
    });
    const fSnaps = await listFollowerSnapshots(VIEWER_CTX, { pageId: page.id });
    assert.equal(fSnaps.length, 1);
    assert.equal(fSnaps[0].followers_count, 14250);
    console.log("   PASS: follower_snapshots verified.");

    console.log("5. Testing daily_records & monthly_snapshots immutability lock triggers...");
    await saveDailyRecord(SYSTEM_CTX, {
      page_id: page.id,
      date: "2026-12-28",
      stories_count: 15,
      reels_count: 2,
      story_min: 15,
      reel_min: 2,
      reel_views_that_day: 2250,
      status: "complete",
      story_ids: ["test_story_1", "test_story_2"],
      reel_ids: ["test_reel_1"],
      locked_at: nowIso,
    });
    // Attempting normal overwrite of locked record must fail at Postgres trigger level
    await assert.rejects(
      () =>
        saveDailyRecord(SYSTEM_CTX, {
          page_id: page.id,
          date: "2026-12-28",
          stories_count: 0,
          reels_count: 0,
          story_min: 15,
          reel_min: 2,
          reel_views_that_day: null,
          status: "missed",
          story_ids: [],
          reel_ids: [],
          locked_at: nowIso,
        }),
      /locked and cannot be overwritten/
    );
    // Explicit admin backfill must succeed
    const backfilled = await saveDailyRecord(
      ADMIN_CTX,
      {
        page_id: page.id,
        date: "2026-12-28",
        stories_count: 16,
        reels_count: 2,
        story_min: 15,
        reel_min: 2,
        reel_views_that_day: 2500,
        status: "complete",
        story_ids: ["test_story_1", "test_story_2"],
        reel_ids: ["test_reel_1"],
        locked_at: nowIso,
      },
      { allowBackfill: true }
    );
    assert.equal(backfilled.stories_count, 16);
    const dailyList = await listDailyRecords(VIEWER_CTX, { pageId: page.id });
    assert.equal(dailyList.length, 1);

    await saveMonthlySnapshot(SYSTEM_CTX, {
      page_id: page.id,
      year: 2026,
      month: 11,
      cycle_start: "2026-11-01",
      cycle_end: "2026-11-30",
      reels_published: 60,
      stories_published: 450,
      month_end_reel_views: 120000,
      month_end_views_gained: 135000,
      month_end_reach: 95000,
      followers_start: 12000,
      followers_end: 14250,
      followers_gained: 2250,
      days_complete: 28,
      days_partial: 2,
      days_missed: 0,
      days_incomplete: 0,
      completion_pct: 93.3,
      locked_at: nowIso,
    });
    await assert.rejects(
      () =>
        saveMonthlySnapshot(SYSTEM_CTX, {
          page_id: page.id,
          year: 2026,
          month: 11,
          cycle_start: "2026-11-01",
          cycle_end: "2026-11-30",
          reels_published: 1,
          stories_published: 1,
          month_end_reel_views: null,
          month_end_views_gained: null,
          month_end_reach: null,
          followers_start: null,
          followers_end: null,
          followers_gained: null,
          days_complete: 0,
          days_partial: 0,
          days_missed: 30,
          days_incomplete: 0,
          completion_pct: 0,
          locked_at: nowIso,
        }),
      /locked and cannot be overwritten/
    );
    const monthlyList = await listMonthlySnapshots(VIEWER_CTX, { pageId: page.id });
    assert.equal(monthlyList.length, 1);
    console.log("   PASS: daily_records & monthly_snapshots immutability lock triggers verified.");

    console.log("6. Testing Super Admin profiles & salted scrypt password auth...");
    const testEmail = "__neon_smoke_admin__@clubx.local";
    const testPw = "NeonVerify#2026!";
    const invited = await inviteTeamMember(ADMIN_CTX, {
      email: testEmail,
      name: "Neon Smoke Admin",
      role: "admin",
      password_hash: hashPassword(testPw),
    });
    testAdminId = invited.id;
    assert.equal(invited.has_password, true);

    const authLookup = await getProfileAuthByEmail(testEmail.toUpperCase());
    assert.ok(authLookup);
    assert.equal(verifyPassword(testPw, authLookup.password_hash), true);
    assert.equal(verifyPassword("WrongPass!", authLookup.password_hash), false);
    console.log("   PASS: Super Admin case-insensitive lookup & salted scrypt auth verified.");

    console.log("7. Testing append-only audit_logs immutability trigger...");
    const audit = await recordAuditLog(SYSTEM_CTX, {
      actor_email: "neon-test@clubx.local",
      action: "neon.integration_test",
      target_type: "database",
      target_id: "neondb",
      summary: "Verified Neon Postgres migrations, RLS, encryption, and triggers.",
      ok: true,
    });
    assert.ok(audit?.id);
    await assert.rejects(
      () => pool.query("DELETE FROM audit_logs WHERE id = $1", [audit.id]),
      /append-only/
    );
    console.log("   PASS: audit_logs append-only trigger verified.");
  } finally {
    console.log("8. Cleaning up temporary test rows (CASCADE)...");
    if (testPageId) {
      await deletePage(ADMIN_CTX, testPageId);
    }
    if (testAdminId) {
      await removeProfile(ADMIN_CTX, testAdminId);
    }

    const remaining = await pool.query<{
      pages: number;
      stories: number;
      media: number;
      daily: number;
      monthly: number;
    }>(`
      SELECT
        (SELECT COUNT(*)::int FROM pages) AS pages,
        (SELECT COUNT(*)::int FROM stories) AS stories,
        (SELECT COUNT(*)::int FROM media) AS media,
        (SELECT COUNT(*)::int FROM daily_records) AS daily,
        (SELECT COUNT(*)::int FROM monthly_snapshots) AS monthly
    `);
    const r = remaining.rows[0];
    assert.equal(r.pages, 0);
    assert.equal(r.stories, 0);
    assert.equal(r.media, 0);
    assert.equal(r.daily, 0);
    assert.equal(r.monthly, 0);
    console.log("   PASS: Cleanup verified (0 test rows remaining in Neon).");
    await pool.end();
  }

  console.log("\nALL 8 LIVE NEON POSTGRES INTEGRATION CHECKS PASSED!");
}

runLiveNeonIntegrationTest().catch((err) => {
  console.error("\nLIVE NEON TEST FAILED:", err);
  process.exit(1);
});
