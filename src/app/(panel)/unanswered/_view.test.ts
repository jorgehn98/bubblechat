// The unanswered questions page: its states, where each row leads and what a client user never receives.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { UnansweredQuestion } from "@/cores/analytics";
import { dictionary } from "@/platform/i18n";
import { UnansweredTemplate } from "@/ui/templates/unanswered/UnansweredTemplate";

import { monthRange, questionText, unansweredProps } from "./_view";

const asked = (over: Partial<UnansweredQuestion> = {}): UnansweredQuestion => ({
  question: "¿Hacéis envíos a Canarias?",
  conversations: 3,
  lastAskedAt: new Date("2026-11-20T10:58:00Z"),
  conversationId: "c1",
  index: 1,
  ...over,
});

const props = (over: Partial<Parameters<typeof unansweredProps>[0]> = {}) =>
  unansweredProps({
    locale: "es",
    m: dictionary("es"),
    admin: false,
    bot: { id: "b1", name: "Faro" },
    options: [
      { value: "b1", label: "Faro" },
      { value: "b2", label: "Chispa" },
    ],
    requestedMonth: "2026-11",
    today: "2026-12-09",
    questions: [asked()],
    status: { enabled: true },
    ...over,
  });
const painted = (over?: Parameters<typeof props>[0]) => renderToStaticMarkup(createElement(UnansweredTemplate, props(over)));

const many = (length: number) => Array.from({ length }, (_unused, index) => asked({ conversationId: `c${index}` }));

describe("a bot's unanswered questions", () => {
  it("leads each row to a conversation and to the knowledge form by position, never with the question in the URL", () => {
    const { view, listMeta, emptyAction } = props({ questions: [asked(), asked({ conversationId: "c2", index: 0, conversations: 1 })] });
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.rows.map((row) => [row.id, row.conversations, row.conversationHref, row.addHref])).toEqual([
      ["c1:1", "3", "/conversations/c1", "/knowledge?bot=b1&question=c1&n=1"],
      ["c2:0", "1", "/conversations/c2", "/knowledge?bot=b1&question=c2&n=0"],
    ]);
    expect(view.rows[0]?.dateTime).toBe("2026-11-20T10:58:00.000Z");
    expect(view.rows[0]?.lastAsked).toContain("20 nov 2026");
    expect(listMeta).toBe("2 preguntas");
    expect(emptyAction).toEqual({ href: "/knowledge?bot=b1", label: "Ver el conocimiento de Faro" });
  });

  it("says a full list is only the most asked ones", () => {
    expect(props({ questions: many(49) }).listMeta).toBe("49 preguntas");
    expect(props({ questions: many(50) }).listMeta).toBe("Las 50 más repetidas");
    expect(props({ questions: [] }).listMeta).toBeUndefined();
  });

  it("leaves out a question with nothing to read once cleaned, from the rows and their count", () => {
    const { view, listMeta } = props({ questions: [asked({ question: "\u200B\u202E " }), asked({ conversationId: "c2" })] });
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.rows.map((row) => row.id)).toEqual(["c2:1"]);
    expect(listMeta).toBe("1 pregunta");
  });

  it("names the month and the bot, gives a client its picker and the admin the way back to the bot", () => {
    const client = props();
    expect(client.subtitle).toBe("Noviembre de 2026 · Faro");
    expect(client.bots?.options).toHaveLength(2);
    expect(client.back).toBeUndefined();
    expect(client.month).toMatchObject({ value: "2026-11", action: "/unanswered" });
    expect(client.month.hidden).toBeUndefined();
    expect(client.texts.note).toContain("Faro");

    const admin = props({ admin: true, options: [] });
    expect(admin.back).toEqual({ href: "/bots/b1", label: "Faro" });
    expect(admin.bots).toBeUndefined();
    expect(admin.month.hidden).toEqual({ bot: "b1" });
  });

  it("says there is nothing in a month without questions, with the way to the knowledge", () => {
    expect(props({ questions: [] }).view).toEqual({ state: "ready", rows: [] });
    expect(painted({ questions: [] })).toContain("Cuando Faro no sepa responder algo");
  });

  it("offers a retry of the same month when the list failed, without promising older data", () => {
    const over = { questions: null };
    expect(props(over).view).toEqual({ state: "error", retryHref: "/unanswered?bot=b1&month=2026-11" });
    expect(painted(over)).toContain("No se pudieron cargar las preguntas.");
    expect(painted(over)).not.toContain("último dato");
  });

  it("says the analysis is off only with nothing to list, with the settings link and its words for the admin alone", () => {
    const off = { questions: [], status: { enabled: false } };
    expect(props(off).view).toEqual({ state: "off" });
    expect(JSON.stringify(props(off))).not.toMatch(/settings|Ajustes/);
    expect(painted(off)).toContain("está apagado");

    expect(props({ ...off, admin: true }).view).toEqual({ state: "off", settingsHref: "/settings/analytics" });
    expect(painted({ ...off, admin: true })).toContain('href="/settings/analytics"');
    // What was analysed before it was switched off is still listed, and an unread status is not "off".
    expect(props({ status: { enabled: false } }).view.state).toBe("ready");
    expect(props({ questions: [], status: null }).view.state).toBe("ready");
  });

  it("reads a month as UTC instants, the last day of a year included", () => {
    expect(monthRange("2026-12-01")).toEqual({ from: new Date("2026-12-01T00:00:00Z"), to: new Date("2027-01-01T00:00:00Z") });
  });

  it("keeps a model's question as one line without characters that would reorder it", () => {
    expect(questionText("  ¿Envíos\n a‮ Canarias?﻿ ")).toBe("¿Envíos a Canarias?");
  });
});
