import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ScopeResult } from "@/cores/access";

const request = vi.hoisted(() => ({ headers: new Headers(), getScope: vi.fn<(headers: Headers, options: { renew: boolean }) => Promise<unknown>>() }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("@/cores/access", () => ({ getScope: request.getScope }));

import { decide, requireAdmin, requireScope } from "./access";

const account = { name: "Ana", email: "ana@example.test" };
const admin: ScopeResult = { status: "ok", scope: { kind: "admin", userId: "a" }, account };
const client: ScopeResult = { status: "ok", scope: { kind: "client", userId: "u", clientId: "c" }, account };

/** Whether each read of the scope asked for the session to be renewed. */
const renewed = () => request.getScope.mock.calls.map(([, options]) => options.renew);

describe("renewing the session", () => {
  beforeEach(() => {
    request.getScope.mockReset().mockResolvedValue(admin);
  });

  it("is for a Server Action and a route handler, which can write the cookie, and never for a page", async () => {
    request.headers = new Headers();
    await requireScope();
    await requireAdmin();
    expect(renewed()).toEqual([false, false]);

    await requireScope({ routeHandler: true });
    await requireAdmin({ routeHandler: true });
    request.headers = new Headers({ "next-action": "40ab" });
    await requireScope();
    expect(renewed()).toEqual([false, false, true, true, true]);
  });
});

describe("decide", () => {
  it("sends an anonymous caller to sign in, remembering only a path on this origin", () => {
    expect(decide({ status: "anonymous" }, { next: "/clients?status=all" })).toEqual({
      kind: "redirect",
      to: "/login?next=%2Fclients%3Fstatus%3Dall",
    });
    for (const next of [undefined, "//evil.example", "https://evil.example", "/\\evil.example"]) {
      expect(decide({ status: "anonymous" }, { next })).toEqual({ kind: "redirect", to: "/login" });
    }
  });

  it("sends a denied caller to the login notice and a pending password change to its page", () => {
    expect(decide({ status: "denied" }, { next: "/clients" })).toEqual({ kind: "redirect", to: "/login?denied=1" });
    expect(decide({ status: "password-change-required", userId: "u", account }, { admin: true })).toEqual({
      kind: "redirect",
      to: "/change-password",
    });
  });

  it("answers a client user on an admin route like a missing route", () => {
    expect(decide(client, { admin: true })).toEqual({ kind: "not-found" });
    expect(decide(client)).toEqual({ kind: "ok", signed: { scope: client.status === "ok" && client.scope, account } });
  });

  it("lets the admin through everywhere", () => {
    expect(decide(admin, { admin: true })).toEqual({ kind: "ok", signed: { scope: { kind: "admin", userId: "a" }, account } });
  });
});