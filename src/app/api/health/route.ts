import { NextResponse } from "next/server";
import { getEncryptionKeyStatus } from "@/lib/crypto";
import { getPool, hasDatabaseUrl, isDemoModeEnabled } from "@/lib/db/pool";

export const dynamic = "force-dynamic";

/**
 * Render health check endpoint (/api/health).
 * Verifies Neon Postgres connectivity, migration readiness, and encryption vault
 * without exposing any secrets, connection strings, or internal stack traces.
 */
export async function GET() {
  const encryption = getEncryptionKeyStatus();
  const dbConfigured = hasDatabaseUrl();
  const demoMode = !dbConfigured && isDemoModeEnabled();

  if (dbConfigured) {
    try {
      const pool = getPool();
      const [pingRes, migRes] = await Promise.all([
        pool.query("SELECT 1 AS ok"),
        pool.query<{ count: number }>(
          "SELECT COUNT(*)::int AS count FROM _pagetracker_migrations"
        ),
      ]);
      const migrationsApplied = Number(migRes.rows[0]?.count ?? 0);

      if (!pingRes.rows[0] || migrationsApplied === 0) {
        return NextResponse.json(
          {
            ok: false,
            database: "migrations_pending",
            migrationsApplied,
            timestamp: new Date().toISOString(),
          },
          { status: 503 }
        );
      }

      if (!encryption.productionSafe) {
        return NextResponse.json(
          {
            ok: false,
            database: "connected",
            migrationsApplied,
            encryption: "misconfigured",
            timestamp: new Date().toISOString(),
          },
          { status: 503 }
        );
      }

      return NextResponse.json({
        ok: true,
        database: "neon_postgres_connected",
        migrationsApplied,
        encryption: "AES-256-GCM",
        perPageEnvVarsRequired: false,
        timestamp: new Date().toISOString(),
      });
    } catch {
      return NextResponse.json(
        {
          ok: false,
          database: "unreachable",
          timestamp: new Date().toISOString(),
        },
        { status: 503 }
      );
    }
  }

  return NextResponse.json({
    ok: encryption.configured,
    database: demoMode ? "local_demo_store" : "local_live_vault",
    encryption: encryption.configured ? "AES-256-GCM" : "missing",
    perPageEnvVarsRequired: false,
    timestamp: new Date().toISOString(),
  });
}
