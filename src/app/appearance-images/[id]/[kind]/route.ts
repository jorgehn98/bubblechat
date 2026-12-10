import type { NextRequest } from "next/server";

import { appearanceImage } from "@/cores/appearances";

import { appearanceImageHeaders } from "../../headers";

/**
 * A logo or an avatar of an appearance, public: the widget shows it on the client's site, where
 * there is no panel session. An unknown id, a kind that is neither, or no image all answer 404.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; kind: string }> }): Promise<Response> {
  const { id, kind } = await params;
  const image = await appearanceImage(id, kind);
  if (image === null) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const version = request.nextUrl.searchParams.get("v");
  return new Response(new Blob([new Uint8Array(image.bytes)]), {
    headers: appearanceImageHeaders(image.type, version === String(image.version)),
  });
}
