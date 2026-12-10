// The title of a detail page: the object's name, and a 404 from the metadata itself when the object is
// missing. Returning no title instead empties the 404 page's own title once the streamed metadata lands
// (WCAG 2.4.2; seen in Chromium on /bots/<unknown id>).
import type { Metadata } from "next";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, runMigrations } from "@/platform/db";

import { generateMetadata as accountTitle } from "./account/page";
import { generateMetadata as appearanceTitle } from "./bots/[id]/appearances/[appearanceId]/page";
import { generateMetadata as mcpServerTitle } from "./bots/[id]/mcp/[serverId]/page";
import { generateMetadata as botTitle } from "./bots/[id]/page";
import { generateMetadata as toolTitle } from "./bots/[id]/tools/[toolId]/page";
import { generateMetadata as clientTitle } from "./clients/[id]/page";
import { admin, seedBot, signedIn } from "./contacts/_test-kit";
import { generateMetadata as documentTitle } from "./knowledge/documents/[id]/page";

let current: ScopeResult;

vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
});
afterAll(async () => {
  await closeDb();
});
beforeEach(() => {
  current = signedIn(admin);
});

const unknown = "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11";
const titleOf = async (metadata: Promise<Metadata>) => (await metadata).title;

describe("detail page titles", () => {
  it("titles a bot, a client and an appearance with their names", async () => {
    const { clientId, botId, appearanceId } = await seedBot();
    expect(await titleOf(botTitle({ params: Promise.resolve({ id: botId }) }))).toMatch(/^Bot /);
    expect(await titleOf(clientTitle({ params: Promise.resolve({ id: clientId }) }))).toMatch(/^Client /);
    expect(await titleOf(appearanceTitle({ params: Promise.resolve({ id: botId, appearanceId }) }))).toMatch(/^Brand /);
  });

  it("answers an unknown or malformed id with a 404 from the metadata, not an empty title", async () => {
    const { botId, appearanceId } = await seedBot();
    const other = await seedBot();
    for (const id of [unknown, "not-an-id"]) {
      await expect(botTitle({ params: Promise.resolve({ id }) })).rejects.toThrow("not-found");
      await expect(clientTitle({ params: Promise.resolve({ id }) })).rejects.toThrow("not-found");
      await expect(documentTitle({ params: Promise.resolve({ id }) })).rejects.toThrow("not-found");
      await expect(toolTitle({ params: Promise.resolve({ id: botId, toolId: id }) })).rejects.toThrow("not-found");
      await expect(mcpServerTitle({ params: Promise.resolve({ id: botId, serverId: id }) })).rejects.toThrow("not-found");
      await expect(appearanceTitle({ params: Promise.resolve({ id: botId, appearanceId: id }) })).rejects.toThrow("not-found");
    }
    // An appearance of another bot is as missing as an unknown one.
    await expect(appearanceTitle({ params: Promise.resolve({ id: other.botId, appearanceId }) })).rejects.toThrow("not-found");
  });

  it("answers the admin's /account, which is a client user's page, with a 404", async () => {
    await expect(accountTitle()).rejects.toThrow("not-found");
  });
});
