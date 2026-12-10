import { NextResponse, type NextRequest } from "next/server";

import { localeSwitch } from "./switch";

/** `GET /locale?to=en&next=/clients`: the language switch of LocaleSelect, also before signing in. */
export function GET(request: NextRequest): NextResponse {
  const https = URL.parse(process.env.BUBBLECHAT_PUBLIC_URL ?? "")?.protocol === "https:";
  const { searchParams } = request.nextUrl;
  const { location, cookie } = localeSwitch(searchParams.get("to"), searchParams.get("next"), {
    https,
    site: request.headers.get("sec-fetch-site"),
  });
  // A relative Location: the Host header is the client's to choose, the path is ours.
  const response = new NextResponse(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
  if (cookie) response.cookies.set(cookie.name, cookie.value, cookie.options);
  return response;
}