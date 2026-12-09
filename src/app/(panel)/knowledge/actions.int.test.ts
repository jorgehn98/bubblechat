import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { getDocument, getOverview } from "@/cores/knowledge";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type * as Jobs from "@/platform/jobs";

import { deleteAndReturnAction } from "./documents/[id]/actions";
import { addAnswerAction, addTextAction, agentAction, deleteDocumentAction, retryDocumentAction } from "./actions";
import { addDocument, clientUser, documentsOf, seedBot } from "./_seed.int";

const hoisted = vi.hoisted(() => ({ sent: [] as unknown[], queueDown: false, refreshed: 0 }));

// The queue is not running in tests: jobs are only recorded, and a flag makes queueing fail so a document fails at once.
vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async (_name: string, data: unknown) => {
    if (hoisted.queueDown) throw new Error("queue down");
    hoisted.sent.push(data);
    return "job";
  },
}));

// Needs the real knowledge core: the actions only need who is asking, the locale and a way to leave the page.
let current: Scope;
vi.mock("../_auth/access", () => ({
  requireScope: async () => ({ scope: current }),
  requireAdmin: async () => {
    if (current.kind !== "admin") throw new Error("not-found");
    return { scope: current };
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({
  refresh: () => {
    hoisted.refreshed++;
  },
  revalidatePath: () => {},
}));
vi.mock("next/navigation", () => ({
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
  hoisted.sent.length = 0;
  hoisted.queueDown = false;
  hoisted.refreshed = 0;
});

const form = (entries: Array<[string, string]> = []) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const redirectOf = async (run: Promise<unknown>): Promise<string> => {
  const error = await run.catch((e: Error) => e);
  if (!(error instanceof Error)) throw new Error("expected a redirect");
  return error.message.replace("redirect:", "");
};
const POLICY = "Returns are accepted within thirty days of delivery.";
const failedDocument = async (botId: string, name = "Stuck") => {
  hoisted.queueDown = true;
  const added = await addDocument(admin, botId, name, POLICY);
  hoisted.queueDown = false;
  return added;
};

const answer = (name: string, text: string) => form([["name", name], ["text", text]]);

describe("addAnswerAction", () => {
  const QUESTION = "Do you ship to the islands?";
  const MISSING = "Write the answer below the question.";

  it("refuses a text with no answer under the question, or under the name given to it, and keeps what was typed", async () => {
    const { botId } = await seedBot(admin);
    // As the form sends it: the question and the empty lines left for the answer.
    const untouched = await addAnswerAction(botId, QUESTION, {}, answer("Shipping", `${QUESTION}\r\n\r\n`));
    expect(untouched.error).toEqual({ mode: "text", fields: { text: MISSING } });
    expect(untouched.values).toEqual({ name: "Shipping", text: `${QUESTION}\r\n\r\n` });
    expect(untouched.openKey).toBe(1);

    const renamed = await addAnswerAction(botId, QUESTION, untouched, answer("Shipping", " Shipping\n"));
    expect(renamed.error).toEqual({ mode: "text", fields: { text: MISSING } });
    expect(renamed.openKey).toBe(2);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("refuses the name of a document the bot already has, which saving would replace", async () => {
    const { botId } = await seedBot(admin);
    await addDocument(admin, botId, "Shipping", POLICY);
    const text = `${QUESTION}\n\nYes.`;

    const refused = await addAnswerAction(botId, QUESTION, {}, answer("  SHIPPING​ ", text));
    expect(refused.error).toEqual({
      mode: "text",
      fields: { name: "There is already a document with this name. Change it so you do not replace it." },
    });
    expect(refused.values).toEqual({ name: "  SHIPPING​ ", text });
    expect(await documentsOf(admin, botId)).toMatchObject([{ name: "Shipping" }]);
  });

  it("saves the answer and leaves the question's URL", async () => {
    const { botId } = await seedBot(admin);
    await addDocument(admin, botId, "Shipping", POLICY);
    expect(await redirectOf(addAnswerAction(botId, QUESTION, {}, answer(QUESTION, `${QUESTION}\n\nYes.`)))).toBe(`/knowledge?bot=${botId}`);
    expect((await documentsOf(admin, botId)).map((d) => d.name).toSorted()).toEqual([QUESTION, "Shipping"]);
  });

  it("answers the bot of another client like a page that does not exist", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    current = clientUser(mine.clientId);
    await expect(addAnswerAction(theirs.botId, QUESTION, {}, answer(QUESTION, "Yes."))).rejects.toThrow("not-found");
    expect(await documentsOf(admin, theirs.botId)).toEqual([]);
  });
});

describe("addTextAction", () => {
  it("adds the text as a document waiting to be ingested and refreshes the page", async () => {
    const { botId } = await seedBot(admin);
    const state = await addTextAction(botId, {}, form([["name", "Returns"], ["text", POLICY]]));
    expect(state).toEqual({});
    expect(hoisted.refreshed).toBe(1);
    expect(await documentsOf(admin, botId)).toMatchObject([{ name: "Returns", type: "text", status: "processing" }]);
    expect(hoisted.sent).toHaveLength(1);
  });

  it("lets a client user add text to its own bot", async () => {
    const { botId, clientId } = await seedBot(admin);
    current = clientUser(clientId);
    expect(await addTextAction(botId, {}, form([["name", "Returns"], ["text", POLICY]]))).toEqual({});
    expect(await documentsOf(admin, botId)).toHaveLength(1);
  });

  it("hands back what was typed, the core's refusal and a key that reopens the dialog each time", async () => {
    const { botId } = await seedBot(admin);
    const posted = form([["name", "Empty"], ["text", "   "]]);
    const first = await addTextAction(botId, {}, posted);
    expect(first).toEqual({ error: { mode: "text", fields: { text: "Fill in this field." } }, values: { name: "Empty", text: "   " }, openKey: 1 });
    const second = await addTextAction(botId, first, posted);
    expect(second.openKey).toBe(2);
    expect(await documentsOf(admin, botId)).toEqual([]);
    expect(hoisted.refreshed).toBe(0);
  });

  it("refuses text over the limit with its code", async () => {
    const { botId } = await seedBot(admin);
    const state = await addTextAction(botId, {}, form([["name", "Big"], ["text", "a".repeat(200_001)]]));
    expect(state.error).toEqual({ mode: "text", code: "too_large" });
    expect(state.values?.name).toBe("Big");
  });

  it("words a name the core refuses under the name field", async () => {
    const { botId } = await seedBot(admin);
    const missing = await addTextAction(botId, {}, form([["name", "  "], ["text", POLICY]]));
    expect(missing.error).toEqual({ mode: "text", fields: { name: "Fill in this field." }, message: undefined });
    const long = await addTextAction(botId, {}, form([["name", "n".repeat(201)], ["text", POLICY]]));
    expect(long.error?.fields).toEqual({ name: "Use at most 200 characters." });
    expect(long.values?.text).toBe(POLICY);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("answers a bot of another client, or one that is not a uuid, like a page that does not exist, and stores nothing", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    current = clientUser(mine.clientId);
    const posted = form([["name", "Returns"], ["text", POLICY]]);
    await expect(addTextAction(theirs.botId, {}, posted)).rejects.toThrow("not-found");
    await expect(addTextAction("nope", {}, posted)).rejects.toThrow("not-found");
    expect(await documentsOf(admin, theirs.botId)).toEqual([]);
  });
});

describe("retryDocumentAction", () => {
  it("queues a failed document again and refreshes", async () => {
    const { botId } = await seedBot(admin);
    const failed = await failedDocument(botId);
    expect(failed).toMatchObject({ status: "failed", errorCode: "ingest_not_queued" });
    await retryDocumentAction(failed.id, form());
    expect(await getDocument(admin, failed.id)).toMatchObject({ status: "processing", errorCode: null });
    expect(hoisted.sent).toEqual([{ documentId: failed.id }]);
    expect(hoisted.refreshed).toBe(1);
  });

  it("leaves a document of another client alone, as if it were not there", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    const failed = await failedDocument(theirs.botId);
    current = clientUser(mine.clientId);
    await retryDocumentAction(failed.id, form());
    expect(await getDocument(admin, failed.id)).toMatchObject({ status: "failed" });
    expect(hoisted.sent).toEqual([]);
  });

  it("does nothing, and does not fail, for a document that is not failed or is already gone", async () => {
    const { botId } = await seedBot(admin);
    const waiting = await addDocument(admin, botId);
    hoisted.sent.length = 0;
    await retryDocumentAction(waiting.id, form());
    await retryDocumentAction(randomUUID(), form());
    expect(hoisted.sent).toEqual([]);
    expect(await getDocument(admin, waiting.id)).toMatchObject({ status: "processing" });
  });

  it("answers an id that is not a uuid like a page that does not exist", async () => {
    await expect(retryDocumentAction("nope", form())).rejects.toThrow("not-found");
  });
});

describe("deleteDocumentAction", () => {
  it("deletes the document of the client's own bot and refreshes", async () => {
    const { botId, clientId } = await seedBot(admin);
    const added = await addDocument(admin, botId);
    current = clientUser(clientId);
    await deleteDocumentAction(added.id, form());
    expect(await documentsOf(admin, botId)).toEqual([]);
    expect(hoisted.refreshed).toBe(1);
  });

  it("leaves a document of another client alone", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    const added = await addDocument(admin, theirs.botId);
    current = clientUser(mine.clientId);
    await deleteDocumentAction(added.id, form());
    expect(await documentsOf(admin, theirs.botId)).toHaveLength(1);
  });

  it("is the same result for a document that is already gone, and a 404 for an id that is not a uuid", async () => {
    await deleteDocumentAction(randomUUID(), form());
    await expect(deleteDocumentAction("nope", form())).rejects.toThrow("not-found");
  });
});

describe("deleteAndReturnAction (the detail page)", () => {
  it("deletes the document and goes back to its bot's list", async () => {
    const { botId } = await seedBot(admin);
    const added = await addDocument(admin, botId);
    expect(await redirectOf(deleteAndReturnAction(added.id, botId, form()))).toBe(`/knowledge?bot=${botId}`);
    expect(await documentsOf(admin, botId)).toEqual([]);
  });

  it("does not delete a document of another client, and still only goes to a path on the panel", async () => {
    const mine = await seedBot(admin);
    const theirs = await seedBot(admin);
    const added = await addDocument(admin, theirs.botId);
    current = clientUser(mine.clientId);
    expect(await redirectOf(deleteAndReturnAction(added.id, mine.botId, form()))).toBe(`/knowledge?bot=${mine.botId}`);
    expect(await documentsOf(admin, theirs.botId)).toHaveLength(1);
    await expect(deleteAndReturnAction(added.id, "//evil.example", form())).rejects.toThrow("not-found");
  });
});

describe("agentAction", () => {
  it("lets the admin switch the agent's use of the knowledge off and on, with a notice", async () => {
    const { botId } = await seedBot(admin);
    expect(await agentAction(botId, {}, form())).toEqual({ notice: { tone: "success", text: "Agent setting saved." } });
    expect(await getOverview(admin, botId)).toMatchObject({ agentEnabled: false });
    await agentAction(botId, {}, form([["agentEnabled", "on"]]));
    expect(await getOverview(admin, botId)).toMatchObject({ agentEnabled: true });
    expect(hoisted.refreshed).toBe(2);
  });

  it("is a page that does not exist for a client user, and changes nothing", async () => {
    const { botId, clientId } = await seedBot(admin);
    current = clientUser(clientId);
    await expect(agentAction(botId, {}, form())).rejects.toThrow("not-found");
    current = admin;
    expect(await getOverview(admin, botId)).toMatchObject({ agentEnabled: true });
  });

  it("answers an unknown bot like a page that does not exist", async () => {
    await expect(agentAction(randomUUID(), {}, form())).rejects.toThrow("not-found");
    await expect(agentAction("nope", {}, form())).rejects.toThrow("not-found");
  });
});
