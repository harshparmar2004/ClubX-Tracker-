import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { syncSinglePage } from "@/lib/jobs/sync-hourly";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const result = await syncSinglePage(id, {
    jobName: "manual-sync",
    forceAllSnapshots: true,
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
