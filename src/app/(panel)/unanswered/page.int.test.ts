import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { closeDb, runMigrations } from "@/platform/db";

import { addMonths, monthStart, utcDay } from "../_billing/format";
import { admin, seedBot, signedIn } from "../contacts/_test-kit";
import { seedUnanswered } from "./_seed.int";
import UnansweredPage from "./page";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
// The shell reads the brand and the client's name; the page's own markup is what is under test.
vi.mock("../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await UnansweredPage({ searchParams: Promise.resolve(query) }));

describe("/unanswered", () => {
  it("lists a client user its own bot's questions, and answers 404 for the bot of another client", async () => {
    const mine = await seedBot();
    const theirs = await seedBot();
    const conversationId = await seedUnanswered(mine, ["Do you ship to the islands?"]);
    await seedUnanswered(theirs, ["Is there a trade discount?"]);
    current = signedIn(mine.client);

    // Its first bot by default.
    const html = await page();
    expect(html).toContain("Do you ship to the islands?");
    expect(html).toContain(`href="/knowledge?bot=${mine.botId}&amp;question=${conversationId}&amp;n=0"`);
    expect(html).not.toContain("trade discount");

    await expect(page({ bot: theirs.botId })).rejects.toThrow("not-found");
    await expect(page({ bot: "nope" })).rejects.toThrow("not-found");
  });

  it("lists only the questions of the month asked for", async () => {
    const seeded = await seedBot();
    await seedUnanswered(seeded, ["Do you ship to the islands?"]);
    current = signedIn(seeded.client);

    const before = addMonths(monthStart(utcDay()), -1).slice(0, 7);
    const html = await page({ bot: seeded.botId, month: before });
    expect(html).toContain(`value="${before}" selected`);
    // Whether the empty month reads as "none" or as "analysis off" depends on the instance's settings.
    expect(html).not.toContain("Do you ship to the islands?");
    expect(await page({ bot: seeded.botId })).toContain("Do you ship to the islands?");
  });

  it("needs the admin to name a bot", async () => {
    const seeded = await seedBot();
    await seedUnanswered(seeded, ["Do you ship to the islands?"]);
    current = signedIn(admin);

    await expect(page()).rejects.toThrow("redirect:/bots");
    expect(await page({ bot: seeded.botId })).toContain("Do you ship to the islands?");
  });
});
