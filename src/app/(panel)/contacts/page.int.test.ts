import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, runMigrations } from "@/platform/db";

import { seedClient, signedIn } from "./_test-kit";
import ContactsPage from "./page";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

describe("/contacts", () => {
  it("answers 404 to a client user naming the bot of another client, or one that does not exist", async () => {
    const mine = await seedClient("ana@example.test");
    const theirs = await seedClient("luis@example.test");
    current = signedIn(mine.client);

    for (const bot of [theirs.botId, "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11"]) {
      await expect(ContactsPage({ searchParams: Promise.resolve({ bot }) })).rejects.toThrow("not-found");
    }
  });
});
