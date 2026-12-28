import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();
import { Pool } from "pg";
import { hashPassword } from "../src/lib/crypto";

/**
 * CLI utility to create or update an authorized Super Admin directly in Neon Postgres.
 * Usage:
 *   npm run db:bootstrap-admin -- admin@clubx.in "StrongPass123!" "Harsh Parmar"
 * Or uses ADMIN_BOOTSTRAP_EMAIL / ADMIN_BOOTSTRAP_PASSWORD from environment.
 */
async function bootstrapAdmin() {
  const email = (process.argv[2] || process.env.ADMIN_BOOTSTRAP_EMAIL || "")
    .trim()
    .toLowerCase();
  const password = (
    process.argv[3] ||
    process.env.ADMIN_BOOTSTRAP_PASSWORD ||
    ""
  ).trim();
  const name = (process.argv[4] || "Super Admin").trim();

  if (!email || !email.includes("@")) {
    console.error(
      "Usage: npm run db:bootstrap-admin -- <email> <password(8+ chars)> [Full Name]"
    );
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters long.");
    process.exit(1);
  }

  const connectionString =
    process.env.DATABASE_URL_UNPOOLED?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    console.error(
      "Missing DATABASE_URL / DATABASE_URL_UNPOOLED. Configure your Neon Postgres URL in .env.local first."
    );
    process.exit(1);
  }

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 15_000,
    ssl: connectionString.includes("localhost")
      ? undefined
      : { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT set_config('app.user_role', 'system', true)`);

    const passwordHash = hashPassword(password);
    const existing = await client.query<{ id: string }>(
      "SELECT id FROM profiles WHERE LOWER(email) = $1 LIMIT 1",
      [email]
    );

    if (existing.rows[0]) {
      await client.query(
        `UPDATE profiles
            SET name = COALESCE(NULLIF($2, ''), name),
                role = 'admin',
                status = 'active',
                password_hash = $3,
                updated_at = NOW()
          WHERE id = $1`,
        [existing.rows[0].id, name, passwordHash]
      );
      console.log(`Updated Super Admin credentials for ${email} (role=admin, status=active).`);
    } else {
      await client.query(
        `INSERT INTO profiles (id, email, name, role, status, password_hash)
         VALUES ($1, $2, $3, 'admin', 'active', $4)`,
        [`admin-${email}`, email, name, passwordHash]
      );
      console.log(`Created Super Admin ${email} (role=admin, status=active).`);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

bootstrapAdmin().catch((err) => {
  console.error(
    "Failed to bootstrap Super Admin:",
    err instanceof Error ? err.message : err
  );
  process.exit(1);
});
