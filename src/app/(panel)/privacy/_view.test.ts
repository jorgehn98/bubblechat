import { describe, expect, it } from "vitest";

import type { ErasureReport, SubjectSearch } from "@/crosscut/privacy";
import { dictionary } from "@/platform/i18n";

import { reportView, resultsView } from "./_view";

const t = dictionary("es").privacy.results;
const names = { bots: new Map([["bot-1", "Faro"]]), clients: new Map([["client-1", "Acme"]]) };

describe("resultsView", () => {
  const search: SubjectSearch = {
    leads: [{ id: "lead-1", botId: "bot-1", clientId: "client-1", conversationId: "conv-1", createdAt: new Date("2026-05-01T10:00:00Z"), reasons: ["email", "conversation"] }],
    conversations: [
      { id: "conv-1", botId: "bot-1", clientId: "client-1", startedAt: new Date("2026-05-01T09:00:00Z"), lastMessageAt: new Date("2026-05-01T10:00:00Z"), reasons: ["email", "lead"] },
      { id: "conv-2", botId: "bot-9", clientId: "client-9", startedAt: new Date("2026-05-02T09:00:00Z"), lastMessageAt: null, reasons: ["id"] },
    ],
    truncated: true,
  };

  it("names the bot and client, words each reason, links each row to where it is checked, and passes the cut on", () => {
    const view = resultsView(search, names, "es", t, "Desconocido");
    expect(view.truncated).toBe(true);
    expect(view.leads).toEqual([
      expect.objectContaining({
        id: "lead-1",
        bot: "Faro",
        client: "Acme",
        href: "/contacts/lead-1",
        reasons: [t.reasons.email, t.reasons.conversation],
      }),
    ]);
    expect(view.conversations.map((c) => [c.id, c.href, c.reasons])).toEqual([
      ["conv-1", "/conversations/conv-1", [t.reasons.email, t.reasons.lead]],
      ["conv-2", "/conversations/conv-2", [t.reasons.id]],
    ]);
  });

  it("says a name that could not be read is unknown, and gives a conversation without messages no date", () => {
    const [, second] = resultsView(search, names, "es", t, "Desconocido").conversations;
    expect(second).toMatchObject({ bot: "Desconocido", client: "Desconocido", date: undefined });
    expect(resultsView(search, names, "es", t, "Desconocido").leads[0]?.date).toMatch(/2026/);
  });
});

const report = (outside: Partial<ErasureReport["outside"]>): ErasureReport => ({
  erased: { leads: 2, conversations: 3 },
  outside: { deliveredLeads: [], possiblyDeliveredLeads: [], externalToolCalls: [], providers: true, analyticsProvider: false, backups: true, backupDays: 27, idRecords: true, browserSession: true, ...outside },
});

describe("reportView", () => {
  it("joins the delivery dates and counts the external calls by tool name, in the panel's language", () => {
    const at = new Date("2026-05-01T10:00:00Z");
    const view = reportView(
      report({
        deliveredLeads: [{ leadId: "a", deliveredAt: at }, { leadId: "b", deliveredAt: new Date("2026-06-02T10:00:00Z") }],
        externalToolCalls: [
          { conversationId: "c1", name: "stock_check", at },
          { conversationId: "c2", name: "stock_check", at },
          { conversationId: "c2", name: "crm_note", at },
        ],
      }),
      "es",
    );
    expect(view.erased).toEqual({ leads: 2, conversations: 3 });
    expect(view.delivered).toMatch(/2026.* y .*2026/);
    expect(view.possible).toBe("");
    expect(view.external).toBe("stock_check (2) y crm_note (1)");
  });

  it("is empty text when nothing went outside", () => {
    expect(reportView(report({}), "en")).toMatchObject({ delivered: "", possible: "", external: "" });
  });

  it("lists the last attempt of the deliveries that were not confirmed", () => {
    const view = reportView(report({ possiblyDeliveredLeads: [{ leadId: "a", lastAttemptAt: new Date("2026-07-03T10:00:00Z") }] }), "es");
    expect(view.possible).toMatch(/2026/);
  });
});
