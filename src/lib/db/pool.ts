import dns from "node:dns";
import { Pool, types, type PoolClient } from "pg";
import { redactSecrets } from "@/lib/crypto";

// Prefer IPv4 when connecting to Neon Postgres poolers to avoid flaky ISP IPv6
// paths to ap-southeast-1:5432 (which cause TLS stalls and ECONNRESET).
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes where setDefaultResultOrder is unsupported
}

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
    const rawUrl = process.env.DATABASE_URL!.trim();
    const isLocal = rawUrl.includes("localhost") || rawUrl.includes("127.0.0.1");
    // Strip libpq-only query flags (`channel_binding`, `sslmode`) that conflict with
    // node-postgres `ssl` config on Node v24 + Neon PgBouncer (4-5x faster TLS handshake
    // and eliminates intermittent `ECONNRESET` / `pg-connection-string` SSL warnings).
    let connectionString = rawUrl;
    if (!isLocal) {
      try {
        const parsed = new URL(rawUrl);
        parsed.searchParams.delete("channel_binding");
        parsed.searchParams.delete("sslmode");
        connectionString = parsed.toString();
      } catch {
        connectionString = rawUrl;
      }
    }
    const pool = new Pool({
      connectionString,
      // Keep a small, warm pool (max 5) to avoid TLS handshake bursts against
      // Neon's remote PgBouncer pooler (which cause ECONNRESET / slow stalls).
      max: 5,
      idleTimeoutMillis: 120_000,
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5_000,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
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

function isTransientConnectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  const code = (err as { code?: string }).code ?? "";
  return (
    msg.includes("econnreset") ||
    msg.includes("connection terminated") ||
    msg.includes("disconnected before secure tls") ||
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("cannot use a pool after calling end") ||
    msg.includes("socket hang up") ||
    code === "57P01" ||
    code === "57P02" ||
    code === "57P03" ||
    code === "08006" ||
    code === "08003"
  );
}

/**
 * Executes a callback inside a Postgres transaction with transaction-local RLS
 * variables (`app.user_role`, `app.user_id`, and optional `app.allow_backfill`).
 * Safe for PgBouncer transaction-mode pooling on Neon, with automatic broken-socket
 * eviction and transient retry on Neon cold-wake / ECONNRESET / TLS blip.
 */
export async function withRlsClient<T>(
  role: RlsRole,
  userId: string | null,
  fn: (client: PoolClient) => Promise<T>,
  options?: { allowBackfill?: boolean }
): Promise<T> {
  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const pool = getPool();
    let client: PoolClient | null = null;
    let destroyClient = false;
    const onClientError = (err: Error) => {
      destroyClient = true;
      console.error(
        "[pagetracker:pg-client] active client connection reset:",
        redactSecrets(err.message)
      );
    };

    try {
      client = await pool.connect();
      client.on("error", onClientError);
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
      lastError = err;
      const transient = isTransientConnectionError(err);
      if (transient) {
        destroyClient = true;
      }
      if (client && !destroyClient) {
        await client.query("ROLLBACK").catch(() => {
          destroyClient = true;
        });
      }
      if (transient && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempt * 250));
        continue;
      }
      throw err;
    } finally {
      if (client) {
        client.off("error", onClientError);
        client.release(destroyClient);
      }
    }
  }

  throw lastError;
}
