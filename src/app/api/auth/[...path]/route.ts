import { NextResponse, type NextRequest } from "next/server";
import { getNeonAuth } from "@/lib/auth/server";
import { isAuthorizedAdminEmail } from "@/lib/db/repository";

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

function resolveHandler(
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH"
): HandlerFn {
  return async (req, ctx) => {
    const neonAuth = getNeonAuth();
    if (!neonAuth) {
      return createNotConfiguredHandler()(req, ctx);
    }

    // Strict email allowlist guard on Neon Auth sign-up / sign-in requests
    if (method === "POST") {
      const { path } = await ctx.params;
      const joined = (path || []).join("/").toLowerCase();
      if (joined.includes("sign-up") || joined.includes("sign-in")) {
        try {
          const cloned = req.clone();
          const body = (await cloned.json().catch(() => null)) as {
            email?: string;
          } | null;
          if (body?.email && typeof body.email === "string") {
            const allowed = await isAuthorizedAdminEmail(body.email);
            if (!allowed) {
              return NextResponse.json(
                {
                  message:
                    "Access denied. This email is not authorized. Ask a Super Admin to add your email in Settings → Super Admins.",
                  error:
                    "Access denied. This email is not authorized. Ask a Super Admin to add your email in Settings → Super Admins.",
                },
                { status: 403 }
              );
            }
          }
        } catch {
          // Non-JSON body; let Neon Auth handle it
        }
      }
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
