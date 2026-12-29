import { Pool, types, type PoolClient } from "pg";
import { redactSecrets } from "@/lib/crypto";

// OID 1082 = PostgreSQL DATE. Return exact 'YYYY-MM-DD' strings as stored in Postgres
// instead of letting node-postgres convert DATE into a server-local JS Date (which shifts
// dates back by 1 day in positive-offset timezones like Asia/Kolkata when serialized to UTC).
types.setTypeParser(1082, (val: string) => val);

declare global {
  var __pagetrackerPgPool: Pool | undefined;
}

export function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim());
}

export function isDemoModeEnabled(): boolean {
  return process.env.USE_DEMO_DATA === "true";
}

export function isLocalLiveStoreEnabled(): boolean {
  return !hasDatabaseUrl() && !isDemoModeEnabled();
}

export function getPool(): Pool {
  if (!hasDatabaseUrl()) {
    throw new Error("DATABASE_URL is not configured.");
  }
  if (!globalThis.__pagetrackerPgPool) {
    const connectionString = process.env.DATABASE_URL!.trim();
    const pool = new Pool({
      connectionString,
      max: 15,
      idleTimeoutMillis: 60_000,
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      ssl: connectionString.includes("localhost")
        ? undefined
        : { rejectUnauthorized: false },
    });

    // Prevent unhandled 'error' events when Neon scales idle computes to zero
    pool.on("error", (err) => {
      console.error(
        "[pagetracker:pg-pool] idle client disconnected:",
        redactSecrets(err.message)
      );
    });

    globalThis.__pagetrackerPgPool = pool;
  }
  return globalThis.__pagetrackerPgPool;
}

export type RlsRole = "admin" | "viewer" | "system";

/**
 * Executes a callback inside a Postgres transaction with transaction-local RLS
 * variables (`app.user_role`, `app.user_id`, and optional `app.allow_backfill`).
 * Safe for PgBouncer transaction-mode pooling on Neon.
 */
export async function withRlsClient<T>(
  role: RlsRole,
  userId: string | null,
  fn: (client: PoolClient) => Promise<T>,
  options?: { allowBackfill?: boolean }
): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `SELECT
         set_config('app.user_role', $1, true),
         set_config('app.user_id', $2, true),
         set_config('app.allow_backfill', $3, true)`,
      [role, userId ?? "", options?.allowBackfill ? "true" : "false"]
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
