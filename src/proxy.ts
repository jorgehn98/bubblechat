import { randomBytes } from "node:crypto";

import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

import { buildPanelCsp, NONCE_HEADER } from "@/app/_security/csp";
import { isPublicPanelPath, PATH_HEADER, safeNextPath } from "@/app/_security/paths";

/**
 * The pages and exports that show what a visitor said or left: conversations, their unanswered questions (also the
 * knowledge form that starts with one), contacts (also a bot's own list), the privacy screen with its export and the
 * activity panel (it names users).
 */
const isPersonalDataPath = ({ pathname, searchParams }: URL): boolean =>
  /^\/(conversations|unanswered|contacts|privacy|activity)(\/|$)/.test(pathname) ||
  /^\/bots\/[^/]+\/contacts(\/|$)/.test(pathname) ||
  (pathname === "/knowledge" && searchParams.has("question"));

/** The «Probar» page of an appearance, where the real widget runs. */
const isTryPath = (pathname: string): boolean => /^\/bots\/[^/]+\/appearances\/[^/]+\/try\/?$/.test(pathname);

/**
 * Panel gate. It only checks that a Better Auth session cookie exists, without opening the
 * database: each page authorizes for real through access.getScope. It also sets a CSP with
 * a fresh nonce per request, which Next.js stamps on its scripts during rendering.
 *
 * Reads process.env directly so a bad value elsewhere in the configuration cannot take the
 * proxy down. Never export `runtime` from this file: the proxy always runs on Node.js and
 * Next.js fails the build when it is set.
 */
export function proxy(request: NextRequest): NextResponse {
  // The Host header is the client's to choose: redirects go to the configured public origin.
  const publicUrl = URL.parse(process.env.BUBBLECHAT_PUBLIC_URL ?? "") ?? new URL(request.url);
  const https = publicUrl.protocol === "https:";
  const nonce = randomBytes(16).toString("base64");
  const { pathname, search } = request.nextUrl;
  const csp = buildPanelCsp(nonce, { dev: process.env.NODE_ENV === "development", https, remoteImages: isTryPath(pathname) });

  let response: NextResponse;
  if (process.env.NODE_ENV === "production" && (pathname === "/dev" || pathname.startsWith("/dev/"))) {
    // The UI gallery is development-only; its pages also call notFound() on their own.
    response = new NextResponse(null, { status: 404 });
  } else if (isPublicPanelPath(pathname) || getSessionCookie(request, { cookiePrefix: "bubblechat" })) {
    const headers = new Headers(request.headers);
    headers.set(NONCE_HEADER, nonce);
    headers.set(PATH_HEADER, pathname + search);
    headers.set("Content-Security-Policy", csp);
    response = NextResponse.next({ request: { headers } });
  } else {
    const login = new URL("/login", publicUrl);
    const next = safeNextPath(pathname + search);
    if (next) login.searchParams.set("next", next);
    response = NextResponse.redirect(login);
  }
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  if (isPersonalDataPath(request.nextUrl)) {
    // Conversation text and contacts are personal data: no cache keeps it, and no link out of these pages learns the URL.
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  if (https) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}

export const config = {
  matcher: [
    {
      // Not the API (route handlers set their own headers), framework or public assets, the
      // health check, the widget script, the white-label logo route or the appearance images
      // (public: the widget shows them on the client's site).
      source: "/((?!api/|_next/|brand/|branding/|appearance-images/|healthz(?:/|$)|widget\\.js$|favicon\\.ico$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};