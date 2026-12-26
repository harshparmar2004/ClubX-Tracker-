import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { getEncryptionKeyStatus } from "@/lib/crypto";
import { hasDatabaseUrl, isDemoModeEnabled } from "@/lib/db/pool";
import {
  listAuditLogs,
  listPagesSafe,
  listSyncLogs,
  listTokenLogs,
} from "@/lib/db/repository";

export const dynamic = "force-dynamic";

/**
 * Super-Admin-only security posture & append-only audit/token/sync log feed.
 * Never returns plaintext tokens or encrypted ciphertexts.
 */
export async function GET(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const limit = Math.max(10, Math.min(150, Number(url.searchParams.get("limit") || 60)));

  const [auditLogs, tokenLogs, syncLogs, pages] = await Promise.all([
    listAuditLogs(auth.ctx, { limit }),
    listTokenLogs(auth.ctx, { limit }),
    listSyncLogs(auth.ctx, { limit }),
    listPagesSafe(auth.ctx),
  ]);

  const pageMap = new Map(
    pages.map((p) => [
      p.id,
      { city_name: p.city_name, username: p.username, owner_label: p.owner_label },
    ])
  );

  const dbConfigured = hasDatabaseUrl();
  const demoMode = !dbConfigured && isDemoModeEnabled();
  const encStatus = getEncryptionKeyStatus();

  return NextResponse.json({
    posture: {
      storageEngine: dbConfigured
        ? "neon_postgres"
        : demoMode
          ? "local_demo"
          : "local_live",
      encryption: "AES-256-GCM",
      encryptionReady: encStatus.productionSafe,
      encryptionPlaceholderWarning: encStatus.isPlaceholder,
      rlsEnforced: true,
      appendOnlyAuditLogs: true,
      perPageEnvVarsRequired: false,
      connectedPagesCount: pages.filter((p) => p.is_connected).length,
      totalPagesCount: pages.length,
    },
    auditLogs,
    tokenLogs: tokenLogs.map((l) => ({
      ...l,
      city_name: pageMap.get(l.page_id)?.city_name ?? "Unknown Page",
      username: pageMap.get(l.page_id)?.username ?? null,
    })),
    syncLogs: syncLogs.map((l) => ({
      ...l,
      city_name: pageMap.get(l.page_id)?.city_name ?? "Unknown Page",
      username: pageMap.get(l.page_id)?.username ?? null,
    })),
  });
}
