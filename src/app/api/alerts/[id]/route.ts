import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { resolveAlert } from "@/lib/db/repository";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    resolved?: boolean;
  };

  try {
    const alert = await resolveAlert(auth.ctx, id, body.resolved !== false);
    return NextResponse.json({ alert });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update alert" },
      { status: 400 }
    );
  }
}
