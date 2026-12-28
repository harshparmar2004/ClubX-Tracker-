import { Pool, type PoolClient } from "pg";
import { redactSecrets } from "@/lib/crypto";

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
      max: 10,
      idleTimeoutMillis: 20_000,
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
    await client.query(`SELECT set_config('app.user_role', $1, true)`, [role]);
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [
      userId ?? "",
    ]);
    if (options?.allowBackfill) {
      await client.query(`SELECT set_config('app.allow_backfill', 'true', true)`);
    }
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
