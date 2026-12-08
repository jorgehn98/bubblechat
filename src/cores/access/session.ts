import { eq } from "drizzle-orm";

import { clientStatus } from "@/cores/clients";
import { getDb } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { getAuth, isRoutedToBetterAuth } from "./internal/auth";
import { accUser } from "./schema";

export type ScopeResult =
  | { status: "anonymous" }
  | { status: "denied" }
  | { status: "password-change-required"; userId: string }
  | { status: "ok"; scope: Scope };

/**
 * The auth route (/api/auth/[...all]): signing in and out go to Better Auth,
 * through its rate limiter; every other path or method is 404.
 */
export async function handleAuthRequest(request: Request): Promise<Response> {
  if (!isRoutedToBetterAuth(request.method, request.url)) return new Response(null, { status: 404 });
  return getAuth().handler(request);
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
  if (user.mustChangePassword) return { status: "password-change-required", userId: user.id };
  return user.role === "admin"
    ? { status: "ok", scope: { kind: "admin", userId: user.id } }
    : { status: "ok", scope: { kind: "client", userId: user.id, clientId: user.clientId as string } };
}