import type { NextRequest } from "next/server";

import { panelBranding, panelLogo } from "@/cores/instance";

import { logoHeaders } from "./headers";

/** The white-label logo, public: the sign-in page shows it before any session exists. */
export async function GET(request: NextRequest): Promise<Response> {
  const [logo, branding] = await Promise.all([panelLogo(), panelBranding()]);
  if (logo === null) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const version = request.nextUrl.searchParams.get("v");
  return new Response(new Blob([new Uint8Array(logo.bytes)]), {
    headers: logoHeaders(logo.type, version !== null && version === branding.logoVersion),
  });
}