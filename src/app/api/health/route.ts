import { NextResponse } from "next/server";
import { getEncryptionKeyStatus } from "@/lib/crypto";
import { getPool, hasDatabaseUrl, isDemoModeEnabled } from "@/lib/db/pool";

export const dynamic = "force-dynamic";

/**
 * Render health check endpoint (/api/health).
 * Verifies Neon Postgres connectivity (when configured) and encryption vault readiness
 * without exposing any secrets, connection strings, or internal stack traces.
 */
export async function GET() {
  const encryption = getEncryptionKeyStatus();
  const dbConfigured = hasDatabaseUrl();
  const demoMode = !dbConfigured && isDemoModeEnabled();

  if (dbConfigured) {
    try {
      const pool = getPool();
      await pool.query("SELECT 1");
      if (!encryption.productionSafe) {
        return NextResponse.json(
          {
            ok: false,
            database: "connected",
            encryption: "misconfigured",
            timestamp: new Date().toISOString(),
          },
          { status: 503 }
        );
      }
      return NextResponse.json({
        ok: true,
        database: "neon_postgres_connected",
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
