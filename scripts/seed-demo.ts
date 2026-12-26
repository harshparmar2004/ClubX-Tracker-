import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { Pool } from "pg";
import { generateDemoDataset } from "../src/lib/demo/generator";
import { resetLocalDemoStore } from "../src/lib/db/repository";

async function seedDemo() {
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!connectionString) {
    console.log(
      "DATABASE_URL is not set — regenerating local demo dataset (.demo-store.json)..."
    );
    const dataset = resetLocalDemoStore();
    console.log(
      `Seeded local demo store: ${dataset.pages.length} city pages, ${dataset.stories.length} stories, ${dataset.media.length} reels, ${dataset.dailyRecords.length} daily records, ${dataset.alerts.length} alerts.`
    );
    return;
  }

  console.log("Seeding Neon Postgres with 15 fake city pages & 45 days of realistic history...");
  const dataset = generateDemoDataset(new Date());

  const pool = new Pool({
    connectionString,
    ssl: connectionString.includes("localhost")
      ? undefined
      : { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT set_config('app.user_role', 'system', true)`);
    await client.query(`SELECT set_config('app.allow_backfill', 'true', true)`);

    // Clear existing operational rows cleanly before seeding
    await client.query(
      "TRUNCATE alerts, token_logs, sync_logs, monthly_snapshots, daily_records, follower_snapshots, media_snapshots, media, stories, pages CASCADE"
    );

    // Upsert app_config
    const c = dataset.appConfig;
    await client.query(
      `UPDATE app_config SET
        meta_app_id = $1,
        encrypted_meta_app_secret = $2,
        redirect_uri = $3,
        timezone = $4,
        daily_cutoff_hour = $5,
        manager_review_time = $6,
        day_grace_hours = $7,
        month_start_day = $8,
        default_story_min = $9,
        default_reel_min = $10,
        sync_frequency_minutes = $11,
        alert_rules = $12::jsonb,
        updated_at = NOW()
      WHERE id = 1`,
      [
        c.meta_app_id,
        c.encrypted_meta_app_secret,
        c.redirect_uri,
        c.timezone,
        c.daily_cutoff_hour,
        c.manager_review_time,
        c.day_grace_hours,
        c.month_start_day,
        c.default_story_min,
        c.default_reel_min,
        c.sync_frequency_minutes,
        JSON.stringify(c.alert_rules),
      ]
    );

    // Upsert demo profiles
    for (const p of dataset.profiles) {
      await client.query(
        `INSERT INTO profiles (id, email, name, role, status, invited_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (email) DO NOTHING`,
        [
          p.id,
          p.email,
          p.name,
          p.role,
          p.status,
          p.invited_by,
          p.created_at,
          p.updated_at,
        ]
      );
    }

    // Insert pages
    for (const p of dataset.pages) {
      await client.query(
        `INSERT INTO pages (
          id, city_name, owner_label, ig_user_id, username, account_type,
          encrypted_token, token_issued_at, token_expires_at, status,
          last_sync_at, last_error, story_min, reel_min, monthly_views_target,
          created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          p.id,
          p.city_name,
          p.owner_label,
          p.ig_user_id,
          p.username,
          p.account_type,
          p.encrypted_token,
          p.token_issued_at,
          p.token_expires_at,
          p.status,
          p.last_sync_at,
          p.last_error,
          p.story_min,
          p.reel_min,
          p.monthly_views_target,
          p.created_at,
          p.updated_at,
        ]
      );
    }

    // Batch insert stories
    for (let i = 0; i < dataset.stories.length; i += 250) {
      const chunk = dataset.stories.slice(i, i + 250);
      const values: unknown[] = [];
      const tuples = chunk.map((s, idx) => {
        const base = idx * 5;
        values.push(s.id, s.page_id, s.posted_at, s.permalink, s.first_seen_at);
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5})`;
      });
      await client.query(
        `INSERT INTO stories (id, page_id, posted_at, permalink, first_seen_at) VALUES ${tuples.join(",")}`,
        values
      );
    }

    // Insert media
    for (const m of dataset.media) {
      await client.query(
        `INSERT INTO media (id, page_id, media_product_type, posted_at, permalink, caption, first_seen_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          m.id,
          m.page_id,
          m.media_product_type,
          m.posted_at,
          m.permalink,
          m.caption,
          m.first_seen_at,
        ]
      );
    }

    // Insert media snapshots
    for (const ms of dataset.mediaSnapshots) {
      await client.query(
        `INSERT INTO media_snapshots (media_id, captured_at, views, reach, likes, comments, shares, saved)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          ms.media_id,
          ms.captured_at,
          ms.views,
          ms.reach,
          ms.likes,
          ms.comments,
          ms.shares,
          ms.saved,
        ]
      );
    }

    // Insert follower snapshots
    for (const fs of dataset.followerSnapshots) {
      await client.query(
        `INSERT INTO follower_snapshots (page_id, captured_at, followers_count)
         VALUES ($1,$2,$3)`,
        [fs.page_id, fs.captured_at, fs.followers_count]
      );
    }

    // Insert daily records
    for (const d of dataset.dailyRecords) {
      await client.query(
        `INSERT INTO daily_records (
          id, page_id, date, stories_count, reels_count, story_min, reel_min,
          reel_views_that_day, status, story_ids, reel_ids, locked_at, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          d.id,
          d.page_id,
          d.date,
          d.stories_count,
          d.reels_count,
          d.story_min,
          d.reel_min,
          d.reel_views_that_day,
          d.status,
          d.story_ids,
          d.reel_ids,
          d.locked_at,
          d.created_at,
          d.updated_at,
        ]
      );
    }

    // Insert locked monthly snapshots (permanent YoY archive)
    for (const ms of dataset.monthlySnapshots) {
      await client.query(
        `INSERT INTO monthly_snapshots (
          id, page_id, year, month, cycle_start, cycle_end,
          reels_published, stories_published,
          month_end_reel_views, month_end_views_gained, month_end_reach,
          followers_start, followers_end, followers_gained,
          days_complete, days_partial, days_missed, days_incomplete,
          completion_pct, locked_at, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [
          ms.id,
          ms.page_id,
          ms.year,
          ms.month,
          ms.cycle_start,
          ms.cycle_end,
          ms.reels_published,
          ms.stories_published,
          ms.month_end_reel_views,
          ms.month_end_views_gained,
          ms.month_end_reach,
          ms.followers_start,
          ms.followers_end,
          ms.followers_gained,
          ms.days_complete,
          ms.days_partial,
          ms.days_missed,
          ms.days_incomplete,
          ms.completion_pct,
          ms.locked_at,
          ms.created_at,
          ms.updated_at,
        ]
      );
    }

    // Insert sync logs
    for (const l of dataset.syncLogs) {
      await client.query(
        `INSERT INTO sync_logs (page_id, job, started_at, finished_at, ok, items_fetched, error)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [l.page_id, l.job, l.started_at, l.finished_at, l.ok, l.items_fetched, l.error]
      );
    }

    // Insert token logs
    for (const t of dataset.tokenLogs) {
      await client.query(
        `INSERT INTO token_logs (page_id, action, at, detail) VALUES ($1,$2,$3,$4)`,
        [t.page_id, t.action, t.at, t.detail]
      );
    }

    // Insert alerts
    for (const a of dataset.alerts) {
      await client.query(
        `INSERT INTO alerts (id, page_id, type, message, created_at, resolved_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [a.id, a.page_id, a.type, a.message, a.created_at, a.resolved_at]
      );
    }

    await client.query("COMMIT");
    console.log(
      `Seeded Neon Postgres: ${dataset.pages.length} city pages, ${dataset.stories.length} stories, ${dataset.media.length} reels, ${dataset.dailyRecords.length} daily records, ${dataset.alerts.length} alerts.`
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seedDemo().catch((err) => {
  console.error("Demo seed failed:", err);
  process.exit(1);
});
