import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";

import { PATH_HEADER, safeNextPath } from "@/app/_security/paths";
import { getScope, type Account, type ScopeResult } from "@/cores/access";
import type { AdminScope, Scope } from "@/platform/domain";

export type Signed<S extends Scope = Scope> = { scope: S; account: Account };

export type Decision = { kind: "ok"; signed: Signed } | { kind: "redirect"; to: string } | { kind: "not-found" };

/**
 * Where a request goes, from the caller's scope. A client user asking for an admin route
 * gets the answer of a route that does not exist. `next` returns the user to the page
 * after signing in, only when it is a path on this origin.
 */
export function decide(result: ScopeResult, { next, admin = false }: { next?: string; admin?: boolean } = {}): Decision {
  switch (result.status) {
    case "anonymous": {
      const back = next === undefined ? null : safeNextPath(next);
      return { kind: "redirect", to: back === null ? "/login" : `/login?${new URLSearchParams({ next: back })}` };
    }
    // The login page shows the notice without redirecting, so this cannot loop.
    case "denied":
      return { kind: "redirect", to: "/login?denied=1" };
    case "password-change-required":
      return { kind: "redirect", to: "/change-password" };
    case "ok":
      if (admin && result.scope.kind !== "admin") return { kind: "not-found" };
      return { kind: "ok", signed: { scope: result.scope, account: result.account } };
  }
}

/**
 * Read once per request. The session is only renewed where its cookie can be written: a route handler, which says so
 * itself, and a Server Action, which the browser sends with `next-action` (a form sent without JavaScript has no such
 * header and just does not renew).
 */
const scopeOf = cache(async (routeHandler: boolean): Promise<ScopeResult> => {
  const request = await headers();
  return getScope(request, { renew: routeHandler || request.has("next-action") });
});

/** The caller's scope (pages, layouts and actions of one render share it). */
export const currentScope = (): Promise<ScopeResult> => scopeOf(false);

/** `routeHandler`: called from a route.ts, whose response can carry a renewed session cookie. */
type Caller = { routeHandler?: boolean };

async function apply(admin: boolean, { routeHandler = false }: Caller): Promise<Signed> {
  // The path the proxy saw: after signing in, an expired session comes back to it.
  const next = (await headers()).get(PATH_HEADER) ?? undefined;
  const decision = decide(await scopeOf(routeHandler), { next, admin });
  if (decision.kind === "redirect") redirect(decision.to);
  if (decision.kind === "not-found") notFound();
  return decision.signed;
}

/**
 * First statement of every panel page, Server Action and route handler (guardian 10).
 * Pass the scope it returns to the cores; never take a client id from the request as the scope.
 */
export function requireScope(caller: Caller = {}): Promise<Signed> {
  return apply(false, caller);
}

/** requireScope, and a client user gets a 404: it cannot tell admin routes from missing ones. */
export async function requireAdmin(caller: Caller = {}): Promise<Signed<AdminScope>> {
  return (await apply(true, caller)) as Signed<AdminScope>;
}