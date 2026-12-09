import { eq } from "drizzle-orm";

import { clientStatus } from "@/cores/clients";
import { getDb } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { getAuth, isRoutedToBetterAuth } from "./internal/auth";
import { noteSignInBlocked } from "./internal/rate-limit-events";
import { accUser } from "./schema";

/** The signed-in person, for display only: authorization goes by `scope`. */
export interface Account {
  name: string;
  email: string;
}

export type ScopeResult =
  | { status: "anonymous" }
  | { status: "denied" }
  | { status: "password-change-required"; userId: string; account: Account }
  | { status: "ok"; scope: Scope; account: Account };

/**
 * The auth route (/api/auth/[...all]): signing in and out go to Better Auth,
 * through its rate limiter; every other path or method is 404. A sign-in the limiter
 * refuses leaves a security event (ACC-D13).
 */
export async function handleAuthRequest(request: Request): Promise<Response> {
  if (!isRoutedToBetterAuth(request.method, request.url)) return new Response(null, { status: 404 });
  const auth = getAuth();
  const response = await auth.handler(request);
  if (response.status === 429 && new URL(request.url).pathname === "/api/auth/sign-in/email") {
    noteSignInBlocked(request, auth.options, Number(response.headers.get("x-retry-after")));
  }
  return response;
}

/**
 * Who is calling, from the session cookie in `headers`, checked against the
 * database on every call: a disabled user or an archived client is denied on
 * the next request. A user who must change their password gets no scope, only
 * their id for changeOwnPassword. Call it from every panel page, Server Action
 * and route handler.
 */
export async function getScope(headers: Headers): Promise<ScopeResult> {
  const session = await getAuth().api.getSession({ headers });
  if (!session) return { status: "anonymous" };
  const [user] = await getDb()
    .select({
      id: accUser.id,
      role: accUser.role,
      clientId: accUser.clientId,
      mustChangePassword: accUser.mustChangePassword,
      disabledAt: accUser.disabledAt,
    })
    .from(accUser)
    .where(eq(accUser.id, session.user.id));
  if (!user || user.disabledAt) return { status: "denied" };
  if (user.role === "user") {
    if (!user.clientId || (await clientStatus(user.clientId)) !== "active") return { status: "denied" };
  }
  const account = { name: session.user.name, email: session.user.email };
  if (user.mustChangePassword) return { status: "password-change-required", userId: user.id, account };
  return user.role === "admin"
    ? { status: "ok", scope: { kind: "admin", userId: user.id }, account }
    : { status: "ok", scope: { kind: "client", userId: user.id, clientId: user.clientId as string }, account };
}