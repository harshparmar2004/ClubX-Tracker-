import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { runAdminBackfill } from "@/lib/jobs/backfill";

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as {
    pageId?: string;
    date?: string;
  };

  if (!body.pageId || !body.date || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
    return NextResponse.json(
      { error: "Valid pageId and date (YYYY-MM-DD) are required." },
      { status: 400 }
    );
  }

  try {
    const result = await runAdminBackfill(auth.ctx, {
      pageId: body.pageId,
      dateKey: body.date,
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Backfill failed" },
      { status: 400 }
    );
  }
}
