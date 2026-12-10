import type { AuditActor } from "@/platform/audit";

import { ForbiddenError } from "./errors";

/**
 * Who is calling, taken from the session only. The type lives in the platform
 * so level-0 cores can receive it without importing `access`, which is the
 * only producer (`getScope`).
 */
export type Scope = { kind: "admin"; userId: string } | { kind: "client"; userId: string; clientId: string };

export type AdminScope = Extract<Scope, { kind: "admin" }>;

export function assertAdmin(scope: Scope): asserts scope is AdminScope {
  if (scope.kind !== "admin") throw new ForbiddenError();
}

export function actorOf(scope: Scope): AuditActor {
  return { type: scope.kind === "admin" ? "admin" : "user", id: scope.userId };
}
