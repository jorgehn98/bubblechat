import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createClientUser, getScope } from "@/cores/access";
import { createClient } from "@/cores/clients";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { POST } from "./route";

const BASE = process.env.BETTER_AUTH_URL as string;
const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

// Each request comes from its own address, in a range no other test file uses (they share the database), so the
// sign-in rate limit never bites here.
let lastIp = 0;

function send(path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  return POST(
    new Request(`${BASE}/api/auth/${path}`, {
      method: "POST",
      headers: { origin: BASE, "x-forwarded-for": `10.32.0.${++lastIp}`, "content-type": "application/json", ...headers },
      body,
      duplex: "half",
    } as RequestInit),
  );
}

/** A 1 MB body sent in 1 KB chunks without a declared length, and how much of it was read. */
function streamedBody() {
  const total = 1024;
  const state = { read: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (state.read === total) return controller.close();
      state.read++;
      controller.enqueue(new Uint8Array(1024).fill(0x20));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

describe("POST /api/auth", () => {
  it.each(["sign-in/email", "sign-out"])("%s answers 413 to a body over 16 KiB without reading the rest", async (path) => {
    const { stream, state } = streamedBody();
    expect((await send(path, stream)).status).toBe(413);
    expect(state.cancelled).toBe(true);
    expect(state.read).toBeLessThan(32);

    const declared = streamedBody();
    expect((await send(path, declared.stream, { "content-length": "16385" })).status).toBe(413);
    expect(declared.state.read).toBeLessThan(2);
  });

  it("signs in with a normal body and signs out without one", async () => {
    const { id: clientId } = await createClient(admin, { name: `Auth route ${randomUUID().slice(0, 8)}` });
    const email = `user-${randomUUID().slice(0, 8)}@example.test`;
    const { userId, temporaryPassword } = await createClientUser(admin, { clientId, email, name: "Ana" });

    const signedIn = await send("sign-in/email", JSON.stringify({ email, password: temporaryPassword }));
    expect(signedIn.status).toBe(200);
    const token = signedIn.headers.getSetCookie().find((cookie) => cookie.startsWith("bubblechat.session_token="));
    const cookie = (token as string).split(";")[0] as string;
    expect(await getScope(new Headers({ cookie }))).toMatchObject({ status: "password-change-required", userId });

    expect((await send("sign-out", undefined, { cookie })).status).toBe(200);
    expect(await getScope(new Headers({ cookie }))).toEqual({ status: "anonymous" });
  });
});
