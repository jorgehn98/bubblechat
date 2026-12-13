import { describe, expect, it } from "vitest";

import { subjectHref } from "./_subject";

const ID = "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c";
const BOT = "9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";

describe("subjectHref", () => {
  it.each([
    ["client", `/clients/${ID}`],
    ["bot", `/bots/${ID}`],
    ["conversation", `/conversations/${ID}`],
    ["lead", `/contacts/${ID}`],
    ["knowledge_document", `/knowledge/documents/${ID}`],
    ["catalogue", `/knowledge/catalogue?bot=${ID}`],
    ["alert", `/activity/alerts/${ID}`],
  ])("links a %s to its page", (type, href) => {
    expect(subjectHref(type, ID)).toBe(href);
  });

  it("links a tool under the bot its event names, and leaves it as text without one", () => {
    expect(subjectHref("tool", ID, { botId: BOT })).toBe(`/bots/${BOT}/tools/${ID}`);
    expect(subjectHref("tool", ID)).toBeNull();
    expect(subjectHref("tool", ID, { botId: "../x" })).toBeNull();
    expect(subjectHref("tool", ID, { botId: 5 })).toBeNull();
  });

  it("links the two instance-wide settings to the settings page whatever their id", () => {
    expect(subjectHref("instance.settings", "1")).toBe("/settings");
    expect(subjectHref("appearances.defaults", "1")).toBe("/settings");
  });

  it("gives text for the types with no page of their own and for ids that are not uuids", () => {
    for (const type of ["user", "appearance", "leads", "model_call", "privacy_request", "alert_key", "unknown"]) expect(subjectHref(type, ID)).toBeNull();
    for (const id of ["not-a-uuid", "../clients", "1"]) expect(subjectHref("client", id)).toBeNull();
  });
});