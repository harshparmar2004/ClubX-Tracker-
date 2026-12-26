import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth/server";
import { createOrUpsertPage } from "@/lib/db/repository";

/**
 * Bulk CSV import of city names (supports single-column `city_name` or two-column `city_name,owner_label`).
 */
export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => ({}))) as { csv?: string };
  const csvText = (body.csv || "").trim();
  if (!csvText) {
    return NextResponse.json(
      { error: "CSV content is required." },
      { status: 400 }
    );
  }

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const imported: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const first = cols[0] || "";
    const second = cols[1] || "";

    // Skip optional header line
    if (
      i === 0 &&
      ["city", "city_name", "name", "location"].includes(first.toLowerCase())
    ) {
      continue;
    }
    if (!first) continue;

    const saved = await createOrUpsertPage(auth.ctx, {
      city_name: first,
      owner_label: second,
      status: "paused",
    });
    imported.push(saved.city_name);
  }

  return NextResponse.json({
    ok: true,
    count: imported.length,
    cities: imported,
  });
}
