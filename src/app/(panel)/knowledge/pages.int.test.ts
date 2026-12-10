import { randomUUID } from "node:crypto";

import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { listBots } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { ingest } from "@/cores/knowledge";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type * as Models from "@/cores/models";
import type * as Jobs from "@/platform/jobs";

import DocumentPage from "./documents/[id]/page";
import KnowledgePage from "./page";
import { seedUnanswered } from "../unanswered/_seed.int";
import { addDocument, clientUser, documentsOf, seedBot, seedSecondBot } from "./_seed.int";

const hoisted = vi.hoisted(() => ({ queueDown: false, modelRefuses: false }));

vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async () => {
    if (hoisted.queueDown) throw new Error("queue down");
    return "job";
  },
}));

// The embeddings service is not reached: a unit vector per text, or the refusal of a 400.
vi.mock("@/cores/models", async (original) => {
  const real = await original<typeof Models>();
  return {
    ...real,
    embed: async ({ values }: { values: string[] }) => {
      if (hoisted.modelRefuses) throw new real.ModelCallError("http_400");
      return { embeddings: values.map(() => Array.from({ length: 1536 }, (_unused, index) => (index === 0 ? 1 : 0))) };
    },
  };
});

// Needs the real knowledge and bots cores: the pages only need who is asking, the locale and a way to leave.
let current: Scope;
vi.mock("../_auth/access", () => ({ requireScope: async () => ({ signed: true, scope: current, account: { name: "Test" } }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
// The shell reads the brand and the client's name; the page's own markup is what is under test.
vi.mock("../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));
// Polling needs the app router, which does not exist here.
vi.mock("./AutoRefresh", () => ({ AutoRefresh: () => null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));

const admin: Scope = { kind: "admin", userId: randomUUID() };
beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = admin;
  hoisted.modelRefuses = false;
  hoisted.queueDown = false;
});

const POLICY = "Returns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt.";
const knowledge = async (query: Record<string, string> = {}) => renderToStaticMarkup(await KnowledgePage({ searchParams: Promise.resolve(query) }));
const detail = async (id: string) => renderToStaticMarkup(await DocumentPage({ params: Promise.resolve({ id }) }));

async function readyDocument(botId: string, name: string) {
  const added = await addDocument(admin, botId, name, POLICY);
  await ingest({ documentId: added.id });
  return added;
}
/** A document the embedding service refused, so it failed with models.call_failed. */
async function failedByModel(botId: string, name: string) {
  const added = await addDocument(admin, botId, name, POLICY);
  hoisted.modelRefuses = true;
  await ingest({ documentId: added.id });
  hoisted.modelRefuses = false;
  return added;
}

describe("the documents page", () => {
  it("needs the admin to name a bot, and answers a malformed or unknown one like a page that does not exist", async () => {
    await expect(knowledge()).rejects.toThrow("redirect:/bots");
    await expect(knowledge({ bot: "nope" })).rejects.toThrow("not-found");
    await expect(knowledge({ bot: randomUUID() })).rejects.toThrow("not-found");
  });

  it("shows the admin the list with its status, the usage line, the finding, the agent switch and the upload route", async () => {
    const { botId } = await seedBot(admin);
    const ready = await readyDocument(botId, "Returns");
    const failed = await failedByModel(botId, "Stuck");
    await addDocument(admin, botId, "Fresh", POLICY);

    const html = await knowledge({ bot: botId });
    expect(html).toContain("3 of 200 documents · 1 of 20,000 chunks");
    expect(html).toContain("Returns");
    expect(html).toContain("Ready");
    expect(html).toContain("Processing");
    expect(html).toContain(`href="/knowledge/documents/${ready.id}"`);
    // The finding names the one failed document and links to it; only that row offers a retry.
    expect(html).toContain("“Stuck” could not be processed.");
    expect(html.match(new RegExp(`href="/knowledge/documents/${failed.id}"`, "g"))).toHaveLength(2);
    expect(html.match(/>Retry</g)).toHaveLength(1);
    expect(html).toContain('name="agentEnabled"');
    expect(html).toContain(`action="/api/knowledge/documents?bot=${botId}"`);
    expect(html).toContain(`href="/knowledge/catalogue?bot=${botId}"`);
  });

  it("lists every document of a bot with more than one page of them", async () => {
    const { botId } = await seedBot(admin);
    for (let n = 1; n <= 130; n++) await addDocument(admin, botId, `Doc ${String(n).padStart(3, "0")}`, POLICY);
    const html = await knowledge({ bot: botId });
    // Newest first: the oldest is on the second page the core hands out.
    expect(html).toContain("Doc 001");
    expect(html).toContain("Doc 130");
    expect(html).toContain("130 of 200 documents");
  }, 60_000);

  it("shows the refusal the upload route redirected with, and ignores a code it does not know", async () => {
    const { botId } = await seedBot(admin);
    expect(await knowledge({ bot: botId, add: "file", error: "encrypted" })).toContain("The PDF is password-protected.");
    const unknown = await knowledge({ bot: botId, add: "file", error: "<script>" });
    expect(unknown).not.toContain("password-protected");
    expect(unknown).not.toContain('role="alert"');
  });

  it("gives a client user its own bots to pick from, the first by default, and no agent switch", async () => {
    const first = await seedBot(admin);
    const secondId = await seedSecondBot(admin, first.clientId, "Chispa");
    await readyDocument(first.botId, "Returns");
    current = clientUser(first.clientId);
    const [defaultBot] = (await listBots(current, { limit: 10 })).items;

    const html = await knowledge();
    expect(html).toContain("Chispa");
    expect(html).toContain("Faro");
    expect(html).toContain(`value="${defaultBot?.id}" selected`);
    expect(html).not.toContain('name="agentEnabled"');
    expect(html).not.toContain("Only the admin changes it");

    const chosen = await knowledge({ bot: secondId });
    expect(chosen).toContain(`value="${secondId}" selected`);
  });

  it("answers a bot of another client like a page that does not exist", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    await readyDocument(theirs.botId, "Secret");
    current = clientUser(mine.clientId);
    await expect(knowledge({ bot: theirs.botId })).rejects.toThrow("not-found");
  });

  it("tells a client user with no bots so, instead of failing", async () => {
    const client = await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` });
    current = clientUser(client.id);
    expect(await knowledge()).toContain("You have no bots yet");
  });
});

describe("the documents page opened from an unanswered question", () => {
  const QUESTION = "Do you ship to the islands?";
  /** The text form's name field filled with the question, and its box with the question and room for the answer. */
  const filled = (html: string) =>
    html.includes(`value="${QUESTION}"`) && new RegExp(`<textarea[^>]*>${QUESTION.replace("?", "\\?")}\n\n</textarea>`).test(html);

  it("starts the text form with the client's own question, and stores nothing by itself", async () => {
    const { botId, clientId } = await seedBot(admin);
    const conversationId = await seedUnanswered({ clientId, botId }, ["Another one?", QUESTION]);
    current = clientUser(clientId);

    const html = await knowledge({ bot: botId, question: conversationId, n: "1" });
    expect(filled(html)).toBe(true);
    // And it is the form on show, not the file one.
    expect(/<button[^>]*aria-selected="true"[^>]*>([^<]*)</.exec(html)?.[1]).toBe(dictionary("en").knowledge.texts.add.modes.text);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("looks as usual for a question of another client, of another bot, or at a position it does not have", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    const secondId = await seedSecondBot(admin, mine.clientId, "Chispa");
    const foreign = await seedUnanswered(theirs, [QUESTION]);
    const sibling = await seedUnanswered({ clientId: mine.clientId, botId: secondId }, [QUESTION]);
    const own = await seedUnanswered(mine, [QUESTION]);
    current = clientUser(mine.clientId);

    const queries: Record<string, string>[] = [
      { question: foreign, n: "0" },
      { question: sibling, n: "0" },
      { question: own, n: "1" },
      { question: own, n: "-1" },
      { question: own },
      { question: "nope", n: "0" },
    ];
    for (const query of queries) {
      const html = await knowledge({ bot: mine.botId, ...query });
      expect(html).not.toContain(QUESTION);
      expect(html).not.toContain('role="alert"');
    }
  });
});

describe("the document page", () => {
  it("shows the admin the embedding model and the raw error code", async () => {
    const { botId } = await seedBot(admin);
    const ready = await readyDocument(botId, "Returns");
    const failed = await failedByModel(botId, "Stuck");

    const html = await detail(ready.id);
    expect(html).toContain("Embedding qwen/qwen3-embedding-8b · 1536");
    // The uploader's name is not known yet: the page says only when, and never claims an account was deleted.
    expect(html).toMatch(/Uploaded on [A-Z][a-z]+ \d{1,2}, \d{4}/);
    expect(html).not.toContain("deleted account");
    expect(html).toContain(POLICY);
    const broken = await detail(failed.id);
    expect(broken).toContain("models.call_failed");
    expect(broken).toContain("The embeddings service did not answer.");
    expect(broken).toContain(`href="/knowledge?bot=${botId}"`);
  });

  it("shows a client user the sentence, without the model or the raw code", async () => {
    const { botId, clientId } = await seedBot(admin);
    const ready = await readyDocument(botId, "Returns");
    const failed = await failedByModel(botId, "Stuck");
    current = clientUser(clientId);

    const html = await detail(ready.id);
    expect(html).toContain(POLICY);
    expect(html).not.toContain("qwen");
    const broken = await detail(failed.id);
    expect(broken).toContain("The embeddings service did not answer.");
    expect(broken).not.toContain("models.call_failed");
  });

  it("answers a document of another client, an unknown one and a malformed id like a page that does not exist", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    const secret = await readyDocument(theirs.botId, "Secret");
    current = clientUser(mine.clientId);
    await expect(detail(secret.id)).rejects.toThrow("not-found");
    await expect(detail(randomUUID())).rejects.toThrow("not-found");
    await expect(detail("nope")).rejects.toThrow("not-found");
  });
});
