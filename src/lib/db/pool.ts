import dns from "node:dns";
import {
  Pool as NeonPool,
  types as neonTypes,
} from "@neondatabase/serverless";
import { Pool as PgPool, types as pgTypes, type PoolClient } from "pg";
import { redactSecrets } from "@/lib/crypto";

// Prefer IPv4 when connecting to remote Postgres hosts to avoid flaky ISP IPv6 paths.
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes where setDefaultResultOrder is unsupported
}

// OID 1082 = PostgreSQL DATE. Return exact 'YYYY-MM-DD' strings as stored in Postgres
// instead of letting node-postgres convert DATE into a server-local JS Date (which shifts
// dates back by 1 day in positive-offset timezones like Asia/Kolkata when serialized to UTC).
pgTypes.setTypeParser(1082, (val: string) => val);
neonTypes.setTypeParser(1082, (val: string) => val);

declare global {
  var __pagetrackerPgPool: PgPool | undefined;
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

function isNeonDatabaseUrl(url: string): boolean {
  return url.includes(".neon.tech");
}

export function getPool(): PgPool {
  if (!hasDatabaseUrl()) {
    throw new Error("DATABASE_URL is not configured.");
  }
  if (!globalThis.__pagetrackerPgPool) {
    const rawUrl = process.env.DATABASE_URL!.trim();
    const isLocal = rawUrl.includes("localhost") || rawUrl.includes("127.0.0.1");

    let pool: PgPool;
    if (isNeonDatabaseUrl(rawUrl)) {
      // Use Neon's official serverless Pool over HTTPS/WebSocket (port 443).
      // Completely eliminates TCP port 5432 ISP resets (ECONNRESET) and TLS stalls
      // while remaining 100% compatible with pg PoolClient & RLS transactions.
      pool = new NeonPool({
        connectionString: rawUrl,
        max: 12,
        idleTimeoutMillis: 60_000,
        connectionTimeoutMillis: 12_000,
      }) as unknown as PgPool;
    } else {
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
      pool = new PgPool({
        connectionString,
        max: 10,
        idleTimeoutMillis: 60_000,
        connectionTimeoutMillis: 15_000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 5_000,
        ssl: isLocal ? undefined : { rejectUnauthorized: false },
      });
    }

    // Prevent unhandled 'error' events when remote computes scale idle sockets
    pool.on("error", (err: Error) => {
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
    msg.includes("enotfound") ||
    msg.includes("connection terminated") ||
    msg.includes("disconnected before secure tls") ||
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("websocket") ||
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
 * Uses Neon WSS port 443 for Neon hosts (immune to port 5432 ISP resets) and
 * standard pg Pool otherwise, with automatic transient retry.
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
      client = (await pool.connect()) as unknown as PoolClient;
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
        await new Promise((r) => setTimeout(r, attempt * 200));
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
