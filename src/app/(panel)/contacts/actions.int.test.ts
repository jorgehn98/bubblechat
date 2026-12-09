import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { getLead } from "@/cores/leads";
import { closeDb, runMigrations } from "@/platform/db";

import { deleteContactAction } from "./actions";
import { admin, seedClient, signedIn } from "./_test-kit";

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

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const noForm = new FormData();

describe("deleteContactAction", () => {
  it("deletes a client user's own contact and goes back to its list", async () => {
    const mine = await seedClient("ana@example.test");
    current = signedIn(mine.client);
    await expect(deleteContactAction(mine.leadId, noForm)).rejects.toThrow("redirect:/contacts");
    expect(await getLead(admin, mine.leadId)).toBeNull();
  });

  it("answers another client's contact, an unknown id and a malformed one with the same 404, and deletes nothing", async () => {
    const mine = await seedClient("ana@example.test");
    const theirs = await seedClient("luis@example.test");
    current = signedIn(mine.client);
    for (const id of [theirs.leadId, "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11", "not-an-id", undefined]) {
      await expect(deleteContactAction(id, noForm)).rejects.toThrow("not-found");
    }
    expect(await getLead(admin, theirs.leadId)).not.toBeNull();
  });

  it("lets the admin delete any contact and goes back to the list of its bot", async () => {
    const seeded = await seedClient("ana@example.test");
    await expect(deleteContactAction(seeded.leadId, noForm)).rejects.toThrow(`redirect:/bots/${seeded.botId}/contacts`);
    expect(await getLead(admin, seeded.leadId)).toBeNull();
  });

  it("sends someone who is not signed in to the sign-in page, and deletes nothing", async () => {
    const seeded = await seedClient("ana@example.test");
    current = { status: "anonymous" };
    await expect(deleteContactAction(seeded.leadId, noForm)).rejects.toThrow("redirect:/login");
    expect(await getLead(admin, seeded.leadId)).not.toBeNull();
  });
});
