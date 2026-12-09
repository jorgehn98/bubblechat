import { parseCookies, parseSetCookieHeader, stripSecureCookiePrefix, toCookieOptions } from "better-auth/cookies/utils";
import { cookies } from "next/headers";

import { getEnv } from "@/platform/config/env";

import { handleAuthRequest } from "./session";

export type SignInResult = { status: "ok" } | { status: "invalid" } | { status: "rate_limited" };

/**
 * Signs in from a Server Action. It goes through `auth.handler` (handleAuthRequest), not
 * `auth.api`, because only the handler applies the sign-in rate limit. Of the incoming
 * headers only the client address (the one the limiter keys on) and the user agent (which
 * the session records) are forwarded.
 * On success the session cookie is set on the Server Action's response.
 *
 * Every credential failure is `invalid`, and `rate_limited` depends on the address alone,
 * so neither says whether the account exists. A disabled user or an archived client signs
 * in like anyone else and is denied by getScope on the next request (ACC-D3).
 */
export async function signIn(headers: Headers, input: { email: string; password: string }): Promise<SignInResult> {
  const response = await authRoute("sign-in/email", headers, {
    body: JSON.stringify({ email: input.email, password: input.password }),
  });
  if (response.status === 429) return { status: "rate_limited" };
  // 400: malformed email or missing field; 401: wrong email or password.
  if (response.status === 400 || response.status === 401) return { status: "invalid" };
  // Anything else is a server or configuration fault (an origin mismatch is 403), not the user's.
  if (!response.ok) throw new Error(`Sign-in failed: ${response.status}`);
  await applySetCookies(response);
  return { status: "ok" };
}

/**
 * Ends the caller's session and clears its cookie on the Server Action's response, through
 * the same route as signIn. Without a session cookie there is nothing to end. If Better Auth
 * refuses (rate limit, server fault), the cookie is expired all the same and the error is
 * thrown: the browser must not keep a cookie whose sign-out the user asked for.
 */
export async function signOut(headers: Headers): Promise<void> {
  const cookie = headers.get("cookie");
  if (cookie === null) return;
  const response = await authRoute("sign-out", headers, { cookie });
  if (response.ok) {
    await applySetCookies(response);
    return;
  }
  const store = await cookies();
  for (const name of parseCookies(cookie).keys()) {
    // bubblechat.session_token, or __Secure-bubblechat.session_token over https.
    if (stripSecureCookiePrefix(name) !== SESSION_COOKIE) continue;
    store.set(name, "", { maxAge: 0, path: "/", httpOnly: true, sameSite: "lax", secure: name.startsWith("__Secure-") });
  }
  throw new Error(`Sign-out failed: ${response.status}`);
}

/** advanced.cookiePrefix in internal/auth.ts + Better Auth's session cookie name. */
const SESSION_COOKIE = "bubblechat.session_token";

async function authRoute(path: string, incoming: Headers, init: { body?: string; cookie?: string }): Promise<Response> {
  const env = getEnv();
  // Better Auth checks the Origin of these POSTs against trustedOrigins.
  const headers = new Headers({ origin: env.BETTER_AUTH_URL, "content-type": "application/json" });
  const ipHeader = env.BUBBLECHAT_CLIENT_IP_HEADER ?? "x-forwarded-for";
  for (const name of [ipHeader, "user-agent"]) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (init.cookie !== undefined) headers.set("cookie", init.cookie);
  return handleAuthRequest(
    new Request(`${env.BETTER_AUTH_URL}/api/auth/${path}`, { method: "POST", headers, body: init.body ?? "{}" }),
  );
}

async function applySetCookies(response: Response): Promise<void> {
  const store = await cookies();
  for (const header of response.headers.getSetCookie()) {
    for (const [name, attributes] of parseSetCookieHeader(header)) store.set(name, attributes.value, toCookieOptions(attributes));
  }
}