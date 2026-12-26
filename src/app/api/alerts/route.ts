import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiSession } from "@/lib/auth/server";
import {
  listAlerts,
  listPagesSafe,
  recordAuditLog,
  resolveAlert,
} from "@/lib/db/repository";
import type { AlertType } from "@/lib/db/types";
import { getClientIp } from "@/lib/security/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireApiSession();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get("status") || "open"; // open | resolved | all
  const typeFilter = (url.searchParams.get("type") || "") as AlertType | "";

  const [allAlerts, pages] = await Promise.all([
    listAlerts(auth.ctx, { unresolvedOnly: false }),
    listPagesSafe(auth.ctx),
  ]);

  const pageMap = new Map(pages.map((p) => [p.id, p]));

  // Fleet-wide live counts across all alerts for KPI strip & filter badges
  const openAlerts = allAlerts.filter((a) => a.resolved_at === null);
  const resolvedAlerts = allAlerts.filter((a) => a.resolved_at !== null);
  const byTypeOpen: Record<AlertType, number> = {
    missed_day: 0,
    token_expiring: 0,
    token_failed: 0,
    sync_failed: 0,
  };
  const affectedPagesSet = new Set<string>();
  for (const a of openAlerts) {
    byTypeOpen[a.type] += 1;
    affectedPagesSet.add(a.page_id);
  }

  let filtered = allAlerts;
  if (statusFilter === "open") {
    filtered = openAlerts;
  } else if (statusFilter === "resolved") {
    filtered = resolvedAlerts;
  }
  if (typeFilter) {
    filtered = filtered.filter((a) => a.type === typeFilter);
  }

  return NextResponse.json({
    alerts: filtered.map((a) => {
      const page = pageMap.get(a.page_id);
      return {
        ...a,
        city_name: page?.city_name ?? "Unknown",
        username: page?.username ?? null,
        owner_label: page?.owner_label ?? "",
      };
    }),
    pages: pages.map((p) => ({
      id: p.id,
      city_name: p.city_name,
      username: p.username,
      owner_label: p.owner_label,
    })),
    summary: {
      openTotal: openAlerts.length,
      resolvedTotal: resolvedAlerts.length,
      allTotal: allAlerts.length,
      affectedPagesOpen: affectedPagesSet.size,
      totalPages: pages.length,
      byTypeOpen,
    },
    isAdmin: auth.user.role === "admin",
  });
}

/** Bulk resolve or reopen selected alerts */
export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    ids?: string[];
    resolved?: boolean;
  };
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
  const resolved = body.resolved !== false;

  if (ids.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one alert id." },
      { status: 400 }
    );
  }

  let updated = 0;
  for (const id of ids) {
    try {
      await resolveAlert(auth.ctx, id, resolved);
      updated += 1;
    } catch {
      // Skip missing IDs gracefully
    }
  }

  await recordAuditLog(auth.ctx, {
    actor_email: auth.user.email,
    action: resolved ? "alerts.bulk_resolved" : "alerts.bulk_reopened",
    target_type: "alert",
    target_id: `${updated} alerts`,
    summary: `${resolved ? "Resolved" : "Reopened"} ${updated} alert(s) in bulk.`,
    ip_address: getClientIp(request),
    ok: true,
  });

  return NextResponse.json({ ok: true, updated });
}
