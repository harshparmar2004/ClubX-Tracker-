import { NextResponse, type NextRequest } from "next/server";
import { getNeonAuth } from "@/lib/auth/server";

type HandlerFn = (
  req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> }
) => Promise<Response>;

function createNotConfiguredHandler(): HandlerFn {
  return async () =>
    NextResponse.json(
      {
        error:
          "Managed Neon Auth is not configured (set NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET).",
      },
      { status: 503 }
    );
}

function resolveHandler(method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH"): HandlerFn {
  return async (req, ctx) => {
    const neonAuth = getNeonAuth();
    if (!neonAuth) {
      return createNotConfiguredHandler()(req, ctx);
    }
    const handlers = neonAuth.handler();
    return handlers[method](req, ctx);
  };
}

export const GET = resolveHandler("GET");
export const POST = resolveHandler("POST");
export const PUT = resolveHandler("PUT");
export const DELETE = resolveHandler("DELETE");
export const PATCH = resolveHandler("PATCH");
