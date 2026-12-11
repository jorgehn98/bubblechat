import { describe, expect, it } from "vitest";

import { shapeBody, type WebhookBody } from "./body";

const CONVERSATION = "11111111-1111-4111-8111-111111111111";

const envelopeOf = (fields: Record<string, string>, extra: Partial<WebhookBody> = {}): WebhookBody => ({
  event: "lead.created",
  lead: { id: "22222222-2222-4222-8222-222222222222", revision: 3, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:05:00.000Z", language: "es", fields },
  bot: { id: "b", name: "Bot" },
  brand: { appearanceId: "a", name: "Brand" },
  conversationId: CONVERSATION,
  ...extra,
});

describe("shapeBody", () => {
  it("leaves the envelope as it is", () => {
    const envelope = envelopeOf({ email: "ana@example.com" });
    expect(shapeBody(envelope, "envelope")).toBe(envelope);
  });

  it("puts the fields at the root with the system keys after them, both ids being the conversation's", () => {
    expect(shapeBody(envelopeOf({ email: "ana@example.com", name: "Ana" }, { event: "lead.updated" }), "flat")).toStrictEqual({
      email: "ana@example.com",
      name: "Ana",
      visitor_id: CONVERSATION,
      conversation_id: CONVERSATION,
      event: "lead.updated",
      revision: 3,
    });
  });

  it("adds test only when the envelope carries it: the example and a contact of a test conversation", () => {
    expect(shapeBody(envelopeOf({ email: "a@b.co" }, { test: true }), "flat")).toMatchObject({ test: true });
    expect(shapeBody(envelopeOf({ email: "a@b.co" }), "flat")).not.toHaveProperty("test");
  });

  it("never overwrites a field: the system key that clashes gets the bc_ prefix, as many times as it takes", () => {
    const body = shapeBody(
      envelopeOf({ email: "a@b.co", event: "my event", revision: "7", bc_event: "mine too", test: "t", bc_test: "mine as well" }, { test: true }),
      "flat",
    );
    expect(body).toStrictEqual({
      email: "a@b.co",
      event: "my event",
      revision: "7",
      bc_event: "mine too",
      test: "t",
      bc_test: "mine as well",
      visitor_id: CONVERSATION,
      conversation_id: CONVERSATION,
      bc_bc_event: "lead.created",
      bc_revision: 3,
      bc_bc_test: true,
    });
  });

  it("counts the keys of fields the form no longer defines, which the stored data still holds", () => {
    expect(shapeBody(envelopeOf({ email: "a@b.co", visitor_id: "old" }), "flat")).toMatchObject({ visitor_id: "old", bc_visitor_id: CONVERSATION, conversation_id: CONVERSATION });
  });
});
