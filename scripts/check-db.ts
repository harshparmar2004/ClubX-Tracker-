import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { getEncryptionKeyStatus } from "../src/lib/crypto";

async function checkDatabase() {
  const enc = getEncryptionKeyStatus();
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "").trim();
  const cronSet = Boolean((process.env.CRON_SECRET || "").trim().length >= 16);
  const demoFlag = process.env.USE_DEMO_DATA === "true";

  console.log("=== ClubX Tracker — Neon Postgres & Deployment Preflight ===");
  console.log(
    `Encryption Key : ${enc.configured ? "SET (AES-256-GCM)" : "MISSING"}${enc.isPlaceholder ? " [WARNING: placeholder key — replace before Render deploy]" : ""}`
  );
  console.log(`CRON_SECRET    : ${cronSet ? "SET" : "MISSING / TOO SHORT"}`);
  console.log(
    `App URL        : ${appUrl || "UNSET (defaults to http://localhost:3000)"}`
  );
  console.log(
    `USE_DEMO_DATA  : ${demoFlag ? "true [WARNING: set to false for production]" : "false (real data mode)"}`
  );

  const pooled = process.env.DATABASE_URL?.trim();
  const unpooled = process.env.DATABASE_URL_UNPOOLED?.trim();
  const connectionString = pooled || unpooled;

  console.log(
    `DATABASE_URL   : ${pooled ? (pooled.includes("-pooler.") ? "SET (Neon pooled)" : "SET (direct)") : "UNSET"}`
  );
  console.log(
    `UNPOOLED URL   : ${unpooled ? (unpooled.includes("-pooler.") ? "SET [WARNING: has -pooler suffix]" : "SET (Neon direct)") : "UNSET (migrations will fall back to DATABASE_URL)"}`
  );

  const migrationsDir = path.join(process.cwd(), "db", "migrations");
  const diskMigrations = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (!connectionString) {
    console.log(
      `\nDatabase       : Not attached yet (${diskMigrations.length} SQL migrations ready in db/migrations).`
    );
    console.log(
      "Next step      : Paste Neon DATABASE_URL + DATABASE_URL_UNPOOLED into .env.local (or Render), then run `npm run db:migrate`."
    );
    return;
  }

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 15_000,
    ssl: connectionString.includes("localhost")
      ? undefined
      : { rejectUnauthorized: false },
  });

  try {
    const versionRes = await pool.query("SELECT version()");
    console.log(
      `\nNeon Postgres  : CONNECTED (${String(versionRes.rows[0]?.version || "").split(",")[0]})`
    );

    const migRes = await pool.query<{ filename: string; applied_at: string }>(
      "SELECT filename, applied_at FROM _pagetracker_migrations ORDER BY filename ASC"
    );
    const appliedSet = new Set(migRes.rows.map((r) => r.filename));
    const pending = diskMigrations.filter((f) => !appliedSet.has(f));
    console.log(
      `Migrations     : ${migRes.rows.length}/${diskMigrations.length} applied${pending.length > 0 ? ` [PENDING: ${pending.join(", ")}]` : " (UP TO DATE)"}`
    );

    const rlsRes = await pool.query<{ tablename: string; rowsecurity: boolean }>(`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT LIKE '_pagetracker_%'
      ORDER BY tablename ASC
    `);
    const unprotected = rlsRes.rows.filter((r) => !r.rowsecurity);
    console.log(
      `Row-Level Sec  : ${rlsRes.rows.length - unprotected.length}/${rlsRes.rows.length} tables ENABLED${unprotected.length > 0 ? ` [WARNING DISABLED: ${unprotected.map((r) => r.tablename).join(", ")}]` : ""}`
    );

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT set_config('app.user_role', 'system', true)`);

      const cfgRes = await client.query(`
        SELECT timezone, daily_cutoff_hour, manager_review_time, day_grace_hours,
               default_story_min, default_reel_min, default_post_min, redirect_uri
          FROM app_config WHERE id = 1
      `);
      const cfg = cfgRes.rows[0];
      if (cfg) {
        console.log(
          `App Config     : ${cfg.timezone} · Cutoff ${cfg.daily_cutoff_hour}:00 (Check ${cfg.manager_review_time}) · Grace ${cfg.day_grace_hours}h · Targets ${cfg.default_story_min} Stories / ${cfg.default_reel_min} Reels / ${cfg.default_post_min} Posts`
        );
      }

      const counts = await client.query(`
        SELECT
          (SELECT COUNT(*)::int FROM profiles WHERE role = 'admin') AS super_admins,
          (SELECT COUNT(*)::int FROM profiles WHERE role = 'admin' AND password_hash IS NOT NULL AND password_hash <> '') AS admins_with_pw,
          (SELECT COUNT(*)::int FROM pages) AS pages_total,
          (SELECT COUNT(*)::int FROM pages WHERE encrypted_token IS NOT NULL AND encrypted_token <> '') AS pages_encrypted,
          (SELECT COUNT(*)::int FROM daily_records) AS daily_records,
          (SELECT COUNT(*)::int FROM monthly_snapshots) AS monthly_snapshots,
          (SELECT COUNT(*)::int FROM audit_logs) AS audit_entries
      `);
      const c = counts.rows[0];
      console.log(
        `Super Admins   : ${c.admins_with_pw}/${c.super_admins} have salted scrypt password set${c.admins_with_pw === 0 ? " [ACTION: run npm run db:bootstrap-admin]" : ""}`
      );
      console.log(
        `Vault Summary  : ${c.pages_encrypted}/${c.pages_total} pages encrypted (AES-256-GCM) · ${c.daily_records} daily records · ${c.monthly_snapshots} monthly snapshots · ${c.audit_entries} audit logs`
      );
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

checkDatabase().catch((err) => {
  console.error(
    "Database check failed:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
