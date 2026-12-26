import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import type { SyncMode } from "@/lib/jobs/sync-hourly";
import {
  getManualSyncStatus,
  startManualSyncJob,
} from "@/lib/jobs/sync-manager";
import { getClientIp } from "@/lib/security/rate-limit";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const state = await getManualSyncStatus();
  return NextResponse.json(state);
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    mode?: SyncMode;
    force?: boolean;
  };
  const mode: SyncMode = body.mode === "full" ? "full" : "daily_live";
  const force = Boolean(body.force);

  const outcome = await startManualSyncJob({
    triggeredBy: auth.user.email,
    actorId: auth.user.id,
    ipAddress: getClientIp(request),
    mode,
    force,
  });

  if (outcome.kind === "cooldown") {
    return NextResponse.json(
      {
        error: `Fleet was just synced. Wait ${outcome.state.cooldownRemainingSeconds}s or force refresh.`,
        cooldownActive: true,
        ...outcome.state,
      },
      { status: 429 }
    );
  }

  return NextResponse.json(
    {
      alreadyRunning: outcome.kind === "already_running",
      ...outcome.state,
    },
    { status: 202 }
  );
}
