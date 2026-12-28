import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { hashPassword } from "../src/lib/crypto";

async function runMigrations() {
  const unpooled = process.env.DATABASE_URL_UNPOOLED?.trim();
  const pooled = process.env.DATABASE_URL?.trim();
  const connectionString = unpooled || pooled;

  if (!connectionString) {
    console.error(
      "Missing DATABASE_URL_UNPOOLED or DATABASE_URL. Configure your Neon connection string in .env.local or Render env vars first."
    );
    process.exit(1);
  }

  if (!unpooled && connectionString.includes("-pooler.")) {
    console.warn(
      "[migrate] Warning: DATABASE_URL_UNPOOLED is not set; running migrations over a pooled (-pooler) host. Set DATABASE_URL_UNPOOLED to Neon's direct connection string for safest DDL execution."
    );
  }

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 20_000,
    ssl: connectionString.includes("localhost")
      ? undefined
      : { rejectUnauthorized: false },
  });

  try {
    const migrationsDir = path.join(process.cwd(), "db", "migrations");
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    await pool.query(`
      CREATE TABLE IF NOT EXISTS _pagetracker_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const applied = await pool.query<{ filename: string }>(
      "SELECT filename FROM _pagetracker_migrations"
    );
    const appliedSet = new Set(applied.rows.map((r) => r.filename));

    let newlyApplied = 0;
    for (const file of files) {
      if (appliedSet.has(file)) {
        console.log(`Skipping already applied migration: ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      console.log(`Applying migration: ${file}...`);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query(
          "INSERT INTO _pagetracker_migrations (filename) VALUES ($1)",
          [file]
        );
        await client.query("COMMIT");
        newlyApplied++;
        console.log(`Applied ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    // Post-migration idempotent bootstrap inside system RLS transaction
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT set_config('app.user_role', 'system', true)`);

      // 1. Align app_config.redirect_uri with NEXT_PUBLIC_APP_URL if still localhost
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "")
        .trim()
        .replace(/\/$/, "");
      if (appUrl && !appUrl.includes("localhost")) {
        const expectedRedirect = `${appUrl}/api/instagram/oauth/callback`;
        const upd = await client.query(
          `UPDATE app_config
              SET redirect_uri = $1, updated_at = NOW()
            WHERE id = 1
              AND (redirect_uri IS NULL OR redirect_uri = '' OR redirect_uri LIKE 'http://localhost%')`,
          [expectedRedirect]
        );
        if ((upd.rowCount ?? 0) > 0) {
          console.log(`Updated app_config.redirect_uri -> ${expectedRedirect}`);
        }
      }

      // 2. Idempotently bootstrap the primary Super Admin from ADMIN_BOOTSTRAP_EMAIL (+ optional ADMIN_BOOTSTRAP_PASSWORD)
      const bootstrapEmail = (process.env.ADMIN_BOOTSTRAP_EMAIL || "")
        .trim()
        .toLowerCase();
      const bootstrapPassword = (
        process.env.ADMIN_BOOTSTRAP_PASSWORD || ""
      ).trim();

      if (bootstrapEmail && bootstrapEmail.includes("@")) {
        const existing = await client.query<{
          id: string;
          password_hash: string | null;
        }>(
          "SELECT id, password_hash FROM profiles WHERE LOWER(email) = $1 LIMIT 1",
          [bootstrapEmail]
        );

        const passwordHash =
          bootstrapPassword.length >= 8
            ? hashPassword(bootstrapPassword)
            : null;

        if (!existing.rows[0]) {
          await client.query(
            `INSERT INTO profiles (id, email, name, role, status, password_hash)
             VALUES ($1, $2, $3, 'admin', 'active', $4)`,
            [
              `bootstrap-${bootstrapEmail}`,
              bootstrapEmail,
              "Super Admin",
              passwordHash,
            ]
          );
          console.log(
            `Bootstrapped Super Admin ${bootstrapEmail} (${passwordHash ? "password hash stored" : "no password set yet — set ADMIN_BOOTSTRAP_PASSWORD or run npm run db:bootstrap-admin"}).`
          );
        } else if (!existing.rows[0].password_hash && passwordHash) {
          await client.query(
            `UPDATE profiles
                SET password_hash = $2, role = 'admin', status = 'active', updated_at = NOW()
              WHERE id = $1`,
            [existing.rows[0].id, passwordHash]
          );
          console.log(
            `Stored initial password hash for Super Admin ${bootstrapEmail}.`
          );
        }
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    console.log(
      `Migrations complete (${newlyApplied} applied, ${files.length} total).`
    );
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
