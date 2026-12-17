import { randomBytes, randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import {
  analysisInput,
  appendAssistantMessage,
  appendVisitorMessage,
  conversationMessages,
  countFeedback,
  erasePerson,
  exportPerson,
  history,
  openSession,
  setMessageFeedback,
  transcript,
} from "./index";
import { cnvMessages } from "./schema";

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const newRef = () => randomBytes(24).toString("base64url");

beforeAll(() => runMigrations(url));
afterAll(() => closeDb());

const newClient = async () => (await createClient(admin, { name: `Feedback ${randomUUID().slice(0, 8)}` })).id;

async function conversation() {
  const clientId = await newClient();
  const botId = `bot_${randomUUID().slice(0, 8)}`;
  const session = await openSession({ clientId, botId, appearanceId: `app_${randomUUID().slice(0, 8)}`, language: "es" });
  await appendVisitorMessage({ conversationId: session.conversationId, text: "¿Hay envío?" });
  const ref = newRef();
  await appendAssistantMessage({ conversationId: session.conversationId, text: "Sí, en 24 horas.", complete: true, ref });
  return { clientId, botId, conversationId: session.conversationId, ref };
}

const feedbackRow = async (conversationId: string) =>
  (
    await getDb()
      .select({ feedback: cnvMessages.feedback, at: cnvMessages.feedbackAt, ref: cnvMessages.ref })
      .from(cnvMessages)
      .where(eq(cnvMessages.conversationId, conversationId))
  );

describe("message feedback", () => {
  it("stores the opaque ref on the assistant message and returns ref/feedback only where it belongs in history", async () => {
    const { conversationId, ref } = await conversation();
    const messages = await history({ conversationId });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ role: "user", ref: null, feedback: null });
    expect(messages[1]).toMatchObject({ role: "assistant", text: "Sí, en 24 horas.", ref, feedback: null });

    const modelReads = await conversationMessages({ conversationId });
    expect(modelReads).toHaveLength(2);
    expect(Object.keys(modelReads[1] ?? {})).not.toContain("feedback");
    expect(Object.keys(modelReads[1] ?? {})).not.toContain("ref");

    const panel = await transcript(admin, conversationId);
    expect(panel?.messages.find((message) => message.role === "assistant")).toMatchObject({ feedback: null });
  });

  it("sets, changes, repeats without moving the date and clears a rating; refuses invalid input and foreign refs", async () => {
    const { conversationId, ref } = await conversation();
    expect(await setMessageFeedback({ conversationId, ref, value: "positive" })).toBe(true);
    expect((await history({ conversationId })).at(-1)?.feedback).toBe("positive");
    expect((await transcript(admin, conversationId))?.messages.find((message) => message.role === "assistant")?.feedback).toBe("positive");
    const analysis = await analysisInput(conversationId);
    expect(analysis?.messages.map((message) => [message.role, message.feedback])).toEqual([
      ["user", null],
      ["assistant", "positive"],
    ]);

    // A repeated value keeps the stored date.
    const fixed = new Date("2026-01-02T03:04:05Z");
    await getDb()
      .update(cnvMessages)
      .set({ feedback: "positive", feedbackAt: fixed })
      .where(and(eq(cnvMessages.conversationId, conversationId), eq(cnvMessages.ref, ref)));
    await setMessageFeedback({ conversationId, ref, value: "positive" });
    expect((await feedbackRow(conversationId)).find((row) => row.feedback === "positive")?.at?.getTime()).toBe(fixed.getTime());

    expect(await setMessageFeedback({ conversationId, ref, value: "negative" })).toBe(true);
    const negative = (await feedbackRow(conversationId)).find((row) => row.feedback === "negative");
    expect(negative?.at?.getTime()).toBeGreaterThan(fixed.getTime());
    expect((await history({ conversationId })).at(-1)?.feedback).toBe("negative");

    expect(await setMessageFeedback({ conversationId, ref, value: null })).toBe(true);
    expect((await history({ conversationId })).at(-1)?.feedback).toBeNull();
    expect((await feedbackRow(conversationId)).every((row) => row.feedback === null && row.at === null)).toBe(true);

    const other = await conversation();
    expect(await setMessageFeedback({ conversationId, ref: other.ref, value: "positive" })).toBe(false);
    expect(await setMessageFeedback({ conversationId, ref: newRef(), value: "positive" })).toBe(false);
    expect(await setMessageFeedback({ conversationId, ref: "not-a-ref", value: "positive" }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await setMessageFeedback({ conversationId, ref, value: "up" as never }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await setMessageFeedback({ conversationId: "not-a-uuid", ref, value: "positive" }).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
    expect(await setMessageFeedback({ conversationId, ref, value: "positive", extra: true } as never).catch((error: unknown) => error)).toBeInstanceOf(InvalidInputError);
  });

  it("counts ratings grouped by conversation owner and filtered by feedback_at", async () => {
    const { clientId, botId, conversationId, ref } = await conversation();
    const since = new Date(Date.now() - 60_000);
    const until = new Date(Date.now() + 60_000);
    await setMessageFeedback({ conversationId, ref, value: "positive" });
    expect(await countFeedback(admin, { by: "bot", since, until, botId })).toEqual({ [botId]: { positive: 1, negative: 0 } });
    expect(Object.values(await countFeedback({ kind: "client", userId: randomUUID(), clientId }, { by: "appearance", since, until }))).toEqual([
      { positive: 1, negative: 0 },
    ]);
    expect(await countFeedback({ kind: "client", userId: randomUUID(), clientId: randomUUID() }, { by: "bot", since, until })).toEqual({});
    expect(await countFeedback(admin, { by: "bot", since: new Date(Date.now() + 60_000), until: new Date(Date.now() + 120_000), botId })).toEqual({});
    await setMessageFeedback({ conversationId, ref, value: null });
    expect(await countFeedback(admin, { by: "bot", since, until, botId })).toEqual({});
  });

  it("exports the rating with the messages and deletes it with the conversation", async () => {
    const { conversationId, ref } = await conversation();
    await setMessageFeedback({ conversationId, ref, value: "negative" });
    const [exported] = await exportPerson(admin, [conversationId]);
    expect(exported?.messages.find((message) => message.role === "assistant")).toMatchObject({ feedback: "negative" });
    expect(exported?.messages.find((message) => message.role === "assistant")?.feedbackAt).toBeInstanceOf(Date);
    expect(exported?.messages.find((message) => message.role === "user")).toMatchObject({ feedback: null, feedbackAt: null });

    expect(await erasePerson(admin, [conversationId])).toBe(1);
    expect(await history({ conversationId })).toEqual([]);
    expect(await transcript(admin, conversationId)).toBeNull();
    expect((await feedbackRow(conversationId)).length).toBe(0);
  });
});
