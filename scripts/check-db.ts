import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { Pool } from "pg";
import { getEncryptionKeyStatus } from "../src/lib/crypto";

async function checkDatabase() {
  const enc = getEncryptionKeyStatus();
  console.log("=== PageTracker Neon Postgres & Security Preflight ===");
  console.log(
    `Encryption Key: ${enc.configured ? "SET (AES-256-GCM)" : "MISSING"}${enc.isPlaceholder ? " [WARNING: placeholder example key — replace before Render deploy]" : ""}`
  );

  const connectionString =
    process.env.DATABASE_URL || process.env.DATABASE_URL_UNPOOLED;
  if (!connectionString) {
    console.log(
      "Database: Not configured (DATABASE_URL unset — running in local demo store mode when USE_DEMO_DATA=true)."
    );
    return;
  }

  const pool = new Pool({
    connectionString,
    ssl: connectionString.includes("localhost")
      ? undefined
      : { rejectUnauthorized: false },
  });

  try {
    const versionRes = await pool.query("SELECT version()");
    console.log(
      `Neon Postgres: CONNECTED (${String(versionRes.rows[0]?.version || "").split(",")[0]})`
    );

    const migRes = await pool.query(
      "SELECT filename, applied_at FROM _pagetracker_migrations ORDER BY filename ASC"
    );
    console.log(`Migrations applied (${migRes.rows.length}):`);
    for (const row of migRes.rows) {
      console.log(`  - ${row.filename} (${new Date(row.applied_at).toISOString()})`);
    }

    const rlsRes = await pool.query(`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT LIKE '_pagetracker_%'
      ORDER BY tablename ASC
    `);
    console.log("Row-Level Security (RLS) status:");
    for (const row of rlsRes.rows) {
      console.log(`  - ${row.tablename}: ${row.rowsecurity ? "ENABLED" : "DISABLED"}`);
    }

    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*)::int FROM profiles WHERE role = 'admin') AS super_admins,
        (SELECT COUNT(*)::int FROM pages) AS pages_total,
        (SELECT COUNT(*)::int FROM pages WHERE encrypted_token IS NOT NULL AND encrypted_token <> '') AS pages_encrypted,
        (SELECT COUNT(*)::int FROM audit_logs) AS audit_entries
    `);
    const c = counts.rows[0];
    console.log(
      `Vault Summary: ${c.super_admins} Super Admins · ${c.pages_encrypted}/${c.pages_total} pages with AES-256-GCM encrypted tokens · ${c.audit_entries} audit log entries.`
    );
  } finally {
    await pool.end();
  }
}

checkDatabase().catch((err) => {
  console.error("Database check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
