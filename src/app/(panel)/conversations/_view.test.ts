import { describe, expect, it } from "vitest";

import type { ConversationUsage } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { callRows, conversationsHref, costText, dayParam, durationText, idParam, mergeByTime, noticesOf, toolDetails, toolItem, toolSummary, usageCost, withoutInvisible } from "./_view";

const patterns = { atLeast: "≥ {cost}", below: "< {min}" };

const usage = (costUsd: string | null, costComplete = true): ConversationUsage => ({
  calls: 1,
  costUsd,
  costComplete,
  inputTokens: 0,
  outputTokens: 0,
  models: [],
});

describe("conversationsHref", () => {
  it("leaves empty values out and encodes the rest", () => {
    expect(conversationsHref({})).toBe("/conversations");
    expect(conversationsHref({ bot: "", appearance: "app 1", from: "2026-01-02" })).toBe("/conversations?appearance=app+1&from=2026-01-02");
    expect(conversationsHref({ bot: "bot_1", cursor: "a&b=c" })).toBe("/conversations?bot=bot_1&cursor=a%26b%3Dc");
  });
});

describe("costText", () => {
  it("formats the decimal text exactly, from cents up to six decimals", () => {
    expect(costText("en", usage("0.100000000001"), patterns)).toBe("$0.10");
    expect(costText("en", usage("0.000012300000"), patterns)).toBe("$0.000012");
    expect(costText("es", usage("1234.5"), patterns)).toBe("1234,50\u00a0US$");
    // A double cannot hold this sum; the string path keeps its last digits.
    expect(costText("en", usage("999999.999999000000"), patterns)).toBe("$999,999.999999");
  });

  it("shows a positive cost that rounds to zero as below the smallest amount, and zero as zero", () => {
    expect(costText("en", usage("0.000000000001"), patterns)).toBe("< $0.000001");
    expect(costText("en", usage("0.000000499999"), patterns)).toBe("< $0.000001");
    expect(costText("en", usage("0.000000500000"), patterns)).toBe("$0.000001");
    expect(costText("en", usage("0.000000000000"), patterns)).toBe("$0.00");
  });

  it("marks a partial total with the pattern and has no text without a known cost", () => {
    expect(costText("en", usage("0.5", false), patterns)).toBe("≥ $0.50");
    expect(costText("en", usage(null, false), patterns)).toBeUndefined();
    expect(costText("en", undefined, patterns)).toBeUndefined();
  });
});

const converted = (amount: string) => ({ kind: "ok" as const, amount, currency: "EUR" as const });

describe("usageCost", () => {
  const texts = { ...patterns, detail: { credits: "{amount} en créditos", noRate: "Sin tipo de cambio" } };

  it("gives the instance currency with the USD credits under it, and a small cost is not shown as 0", () => {
    expect(usageCost("es", usage("0.036800000000"), converted("0.033973412112"), texts)).toEqual({
      cost: "0,033973\u00a0€",
      credits: "0,0368\u00a0US$ en créditos",
    });
    expect(usageCost("es", usage("0.000000200000"), converted("0.000000184638"), texts).cost).toBe("< 0,000001\u00a0€");
  });

  it("keeps the USD figure alone in a USD instance or without a conversion, and says a missing rate", () => {
    expect(usageCost("en", usage("0.5"), { kind: "ok", amount: "0.5", currency: "USD" }, texts)).toEqual({ cost: "$0.50" });
    expect(usageCost("en", usage("0.5"), undefined, texts)).toEqual({ cost: "$0.50" });
    expect(usageCost("en", usage("0.5"), { kind: "no_rate", currency: "EUR" }, texts)).toEqual({ cost: "Sin tipo de cambio", credits: "$0.50 en créditos" });
    expect(usageCost("en", usage(null), undefined, texts)).toEqual({ cost: "—" });
  });
});

describe("callRows", () => {
  const texts = {
    ...patterns,
    purpose: { chat: "Respuesta", analytics: "Análisis", embedding: "Embeddings", rerank: "Reordenación" },
    outcome: { started: "En curso", completed: "Completa", aborted: "Cancelada", failed: "Fallida" },
    costState: { pending: "Pendiente", unavailable: "No disponible" },
  };
  const call = { at: new Date("2026-12-08T09:00:01Z"), step: 0, purpose: "chat" as const, model: "m/x", provider: "River", inputTokens: 12000, outputTokens: null, costUsd: "0.0021", costState: "known" as const, outcome: "completed" as const };

  it("gives the provider, the tokens and the cost of each call in USD credits", () => {
    expect(callRows("es", [call], texts)[0]).toMatchObject({ purpose: "Respuesta", model: "m/x", provider: "River", tokens: "12.000 / —", cost: "0,0021\u00a0US$", outcome: { label: "Completa", tone: "ok" } });
  });

  it("shows a dash, not 0 / 0, for a call that never reported tokens", () => {
    expect(callRows("en", [{ ...call, inputTokens: null, outputTokens: null, costUsd: null, costState: "unavailable", outcome: "failed" }], texts)[0]?.tokens).toBe("—");
    expect(callRows("en", [{ ...call, inputTokens: 0, outputTokens: 0 }], texts)[0]?.tokens).toBe("0 / 0");
  });

  it("says a cost that is not known instead of a figure, and keeps a missing provider null", () => {
    const [pending, unavailable] = callRows("en", [{ ...call, provider: null, costUsd: null, costState: "pending", outcome: "started" }, { ...call, costUsd: null, costState: "unavailable", outcome: "failed" }], texts);
    expect([pending?.provider, pending?.cost, unavailable?.cost, unavailable?.outcome.tone]).toEqual([null, "Pendiente", "No disponible", "danger"]);
  });
});

describe("idParam", () => {
  it("keeps ids and drops everything else", () => {
    expect(idParam("bot_1")).toBe("bot_1");
    expect(idParam(" app:web.2 ")).toBe("app:web.2");
    for (const bad of ["", "has space", "<b>x</b>", "x".repeat(129), "a/b", undefined]) expect(idParam(bad)).toBeUndefined();
  });
});

describe("dayParam", () => {
  it("keeps real calendar dates in the accepted years", () => {
    expect(dayParam("2026-12-09")).toBe("2026-12-09");
    expect(dayParam("2024-02-29")).toBe("2024-02-29");
  });

  it("drops anything else, each on its own", () => {
    for (const bad of ["2026-02-30", "2025-02-29", "2026-13-01", "1969-12-31", "3000-01-01", "2026-1-1", "2026-12-09T10:00:00Z", "", undefined]) {
      expect(dayParam(bad)).toBeUndefined();
    }
  });
});

const lang = (code: string) => ({ aiNotice: `ai-${code}`, privacy: `privacy-${code}` });

describe("noticesOf", () => {
  const shown = (code: string) => ({ ...lang(code), lang: code });
  // Only the fields noticesOf reads; the rest of LangTexts is irrelevant here.
  const texts = { es: lang("es"), en: lang("en") } as unknown as Parameters<typeof noticesOf>[0]["texts"];

  it("uses the conversation's language, matched by its primary subtag", () => {
    expect(noticesOf({ languages: ["es", "en"], texts }, "en")).toEqual(shown("en"));
    expect(noticesOf({ languages: ["es", "en"], texts }, "en-GB")).toEqual(shown("en"));
  });

  it("falls back to the appearance's first language, and says which one the texts are in", () => {
    expect(noticesOf({ languages: ["en", "es"], texts }, "fr")).toEqual(shown("en"));
    expect(noticesOf({ languages: ["es"], texts }, "en")).toEqual(shown("es"));
  });

  it("has none without languages", () => {
    expect(noticesOf({ languages: [], texts }, "es")).toBeUndefined();
  });
});

describe("durationText", () => {
  it("shows seconds with one decimal in the language's format", () => {
    expect(durationText("es", 1234)).toBe("1,2 s");
    expect(durationText("en", 1234)).toBe("1.2 s");
    expect(durationText("en", 100)).toBe("0.1 s");
    expect(durationText("en", 12_345)).toBe("12.3 s");
  });

  it("says under a tenth of a second instead of 0.0", () => {
    expect(durationText("en", 0)).toBe("< 0.1 s");
    expect(durationText("es", 99)).toBe("< 0,1 s");
  });
});

describe("toolDetails", () => {
  it("shows only the parts the call has, as indented JSON", () => {
    expect(toolDetails({ input: { query: "horario" }, resultCount: 2, code: null })).toBe(
      '{\n  "input": {\n    "query": "horario"\n  },\n  "results": 2\n}',
    );
    expect(toolDetails({ input: null, resultCount: 0, code: "tool.timeout" })).toBe('{\n  "results": 0,\n  "error": "tool.timeout"\n}');
    expect(toolDetails({ input: null, resultCount: null, code: null })).toBeUndefined();
  });

  it("strips control and format characters from what was recorded, keys and values, and keeps the line breaks and ZWJ", () => {
    const details = toolDetails({ input: { "k\u202Ey": "a\u202Eb\u2066c\u0085d\ne", family: "👩\u200D👩" }, resultCount: null, code: null })!;
    expect(details).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u0085]/u);
    expect(details).toContain('"ky"');
    expect(details).toContain('"abcd\\ne"');
    expect(details).toContain("👩\u200D👩");
  });

  it("keeps a falsy input that was recorded", () => {
    expect(toolDetails({ input: 0, resultCount: null, code: null })).toBe('{\n  "input": 0\n}');
  });
});

const at = (second: number, label: string) => ({ at: new Date(second * 1000), label });

describe("withoutInvisible", () => {
  it("drops the byte order mark, which counts as whitespace, even when it keeps the line breaks", () => {
    expect(withoutInvisible("a\uFEFFb\nc\td e", true)).toBe("ab\nc\td e");
  });
});

describe("mergeByTime", () => {
  it("interleaves two ordered lists and puts the first list's entry first on a tie", () => {
    const messages = [at(1, "m1"), at(5, "m2"), at(5, "m3")];
    const calls = [at(2, "c1"), at(5, "c2"), at(9, "c3")];
    expect(mergeByTime(messages, calls).map((entry) => entry.label)).toEqual(["m1", "c1", "m2", "m3", "c2", "c3"]);
    expect(mergeByTime(messages, [])).toEqual(messages);
    expect(mergeByTime([], calls)).toEqual(calls);
  });
});

type Call = Parameters<typeof toolSummary>[0];
const call = (over: Partial<Call>): Call => ({ name: "search_catalogue", status: "ok", code: null, input: null, resultCount: null, ...over });
const es = dictionary("es").conversations.detail.tools;
const en = dictionary("en").conversations.detail.tools;
const quotedEn = (query: string) => toolSummary(call({ input: { query } }), en);

describe("toolSummary", () => {
  it("reads each built-in tool in the panel's language, with the recorded value quoted", () => {
    const said = (c: Partial<Call>) => toolSummary(call(c), es);
    expect(said({ input: { query: "cargador negro" } })).toBe("Buscó en el catálogo: “cargador negro”");
    expect(said({ name: "search_knowledge", input: { query: "envío a Canarias" } })).toBe("Consultó el conocimiento: “envío a Canarias”");
    expect(said({ name: "get_catalogue_item", input: { references: ["DL-100"] } })).toBe("Consultó una referencia del catálogo: “DL-100”");
    expect(said({ name: "get_catalogue_item", input: { references: ["DL-100", "DL-200"], columns: ["price"] } })).toBe("Consultó varias referencias del catálogo: “DL-100, DL-200”");
    // As recorded before 1.0.6.
    expect(said({ name: "get_catalogue_item", input: { reference: "DL-100" } })).toBe("Consultó una referencia del catálogo: “DL-100”");
    expect(said({ name: "begin_contact" })).toBe("Mostró el aviso de privacidad y pidió los datos de contacto");
    expect(said({ name: "save_contact", input: { fields: ["email"] }, resultCount: 1 })).toBe("Registró un contacto");
    expect(toolSummary(call({ input: { query: "black charger" } }), en)).toBe("Searched the catalogue: “black charger”");
    expect(toolSummary(call({ name: "save_contact", resultCount: 1 }), en)).toBe("Saved a contact");
  });

  it("says a contact was not saved when the save did not produce one, without saying why", () => {
    expect(toolSummary(call({ name: "save_contact", resultCount: 0 }), es)).toBe("No se guardó el contacto");
    expect(toolSummary(call({ name: "save_contact", resultCount: null }), es)).toBe("No se guardó el contacto");
    expect(toolSummary(call({ name: "save_contact", resultCount: 0 }), en)).toBe("The contact was not saved");
  });

  it("names no tool that is not a built-in", () => {
    const summary = toolSummary(call({ name: "registrar_contacto", input: { email: "a@b.c" } }), es);
    expect(summary).toBe("Usó una herramienta externa");
    expect(toolSummary(call({ name: "crm_lookup" }), en)).toBe("Used an external tool");
  });

  it("reads a failed call as a failed attempt, in every case", () => {
    expect(toolSummary(call({ status: "error", input: { query: "cargador negro" } }), es)).toBe("No pudo buscar en el catálogo: “cargador negro”");
    expect(toolSummary(call({ name: "search_knowledge", status: "error" }), es)).toBe("No pudo consultar el conocimiento");
    expect(toolSummary(call({ name: "get_catalogue_item", status: "error", input: { references: ["X"] } }), es)).toBe(
      "No pudo consultar la referencia del catálogo: “X”",
    );
    expect(toolSummary(call({ name: "get_catalogue_item", status: "error", input: { references: ["X", "Y"] } }), en)).toBe(
      "Could not look up several catalogue references: “X, Y”",
    );
    expect(toolSummary(call({ name: "begin_contact", status: "error" }), es)).toBe("No pudo mostrar el aviso de privacidad ni pedir los datos de contacto");
    expect(toolSummary(call({ name: "save_contact", status: "error", resultCount: 1 }), es)).toBe("No pudo registrar el contacto");
    expect(toolSummary(call({ name: "anything", status: "error" }), es)).toBe("No pudo usar una herramienta externa");
    expect(toolSummary(call({ status: "error", input: { query: "x" } }), en)).toBe("Could not search the catalogue: “x”");
  });

  it("strips control and format characters from the quote, so a bidi override cannot reorder the line", () => {
    expect(quotedEn("black \u202Echarger\u202C bolt")).toBe("Searched the catalogue: “black charger bolt”");
    expect(quotedEn("a\u2066b\u2069c\u200Bd\u0007e\nf")).toBe("Searched the catalogue: “abcde f”");
    // The joiners of some scripts and emoji stay.
    expect(quotedEn("👩\u200D👩 \u200Cx")).toBe("Searched the catalogue: “👩\u200D👩 \u200Cx”");
    // Nothing left to quote once they are gone.
    expect(quotedEn("\u202E\u200B")).toBe("Searched the catalogue");
  });

  it("leaves the quote out when the recorded value is not usable text", () => {
    const inputs: unknown[] = [null, undefined, {}, [], "cargador", 5, { query: 5 }, { query: null }, { query: { a: 1 } }, { query: "  \n " }, { omitted: "too_long" }, { reference: "x" }];
    for (const input of inputs) expect(toolSummary(call({ input }), es)).toBe("Buscó en el catálogo");
    for (const input of [{ query: "x" }, { omitted: "too_long" }, { references: [] }, { references: [5, null] }, { reference: 5 }]) {
      expect(toolSummary(call({ name: "get_catalogue_item", input }), es)).toBe("Consultó una referencia del catálogo");
    }
  });

  it("trims the value, collapses its whitespace and shortens it to 120 characters with an ellipsis", () => {
    expect(toolSummary(call({ input: { query: "  cargador \n  rápido\t60  " } }), es)).toBe("Buscó en el catálogo: “cargador rápido 60”");
    const exact = "a".repeat(120);
    expect(toolSummary(call({ input: { query: exact } }), es)).toBe(`Buscó en el catálogo: “${exact}”`);
    expect(toolSummary(call({ input: { query: "a".repeat(300) } }), es)).toBe(`Buscó en el catálogo: “${"a".repeat(119)}…”`);
  });

  it("does not cut a character in two when it shortens", () => {
    const summary = toolSummary(call({ input: { query: "💡".repeat(200) } }), es);
    expect(summary).toBe(`Buscó en el catálogo: “${"💡".repeat(119)}…”`);
    expect(summary.isWellFormed()).toBe(true);
  });
});

describe("a call that did not run on purpose", () => {
  const external = { id: "tc_2", name: "enviar_manual", status: "error" as const, durationMs: 20, input: null, resultCount: null };

  it("reads as waiting for the privacy notice, not as a failure, for the admin and the client", () => {
    const client = toolItem({ ...external, code: "notice_required" }, { admin: false, locale: "es", texts: es });
    expect(client).toMatchObject({ summary: "Antes de usar una herramienta externa mostró el aviso de privacidad", waiting: true, ok: false });
    expect(client).not.toHaveProperty("name");
    expect(toolItem({ ...external, code: "notice_required" }, { admin: true, locale: "en", texts: en })).toMatchObject({
      summary: "Showed the privacy notice before using an external tool",
      waiting: true,
      name: "enviar_manual",
    });
    expect(toolItem({ ...external, code: "timeout" }, { admin: false, locale: "es", texts: es })).not.toHaveProperty("waiting");
  });

  it("reads a contact that was not saved as not saved, never as a call that went right", () => {
    const save = { id: "tc_3", name: "save_contact", status: "ok" as const, code: null, durationMs: 40, input: { fields: ["email"] } };
    expect(toolItem({ ...save, resultCount: 0 }, { admin: false, locale: "es", texts: es })).toMatchObject({ summary: "No se guardó el contacto", notSaved: true });
    expect(toolItem({ ...save, resultCount: 0 }, { admin: true, locale: "en", texts: en })).toMatchObject({ summary: "The contact was not saved", notSaved: true });
    expect(toolItem({ ...save, resultCount: 1 }, { admin: false, locale: "es", texts: es })).not.toHaveProperty("notSaved");
    expect(toolItem({ ...save, status: "error", code: "internal", resultCount: null }, { admin: false, locale: "es", texts: es })).not.toHaveProperty("notSaved");
  });

  it("reads a call the turn ended under as interrupted and maybe done, not as failed", () => {
    expect(toolItem({ ...external, code: "cancelled" }, { admin: false, locale: "es", texts: es })).toMatchObject({
      summary: "La respuesta se cortó mientras usaba una herramienta externa: puede que el sistema externo la completara",
      interrupted: true,
      ok: false,
    });
    const save = { id: "tc_4", name: "save_contact", status: "error" as const, code: "cancelled", durationMs: 40, input: null, resultCount: null };
    expect(toolItem(save, { admin: true, locale: "en", texts: en })).toMatchObject({ summary: "The answer was cut off while it saved a contact: it may have been saved", interrupted: true });
    expect(toolSummary(call({ status: "error", code: "cancelled" }), es)).toBe("No pudo buscar en el catálogo");
    expect(toolItem({ ...external, code: "tool_failed" }, { admin: false, locale: "es", texts: es })).not.toHaveProperty("interrupted");
  });

  it("says that a tool that was not answering was not tried again", () => {
    expect(toolSummary(call({ name: "crm_lookup", status: "error", code: "not_retried" }), es)).toBe("No volvió a intentar una herramienta externa que no respondía");
    expect(toolSummary(call({ name: "crm_lookup", status: "error", code: "not_retried" }), en)).toBe("Did not retry an external tool that was not answering");
  });
});

describe("toolItem", () => {
  const recorded = {
    id: "tc_1",
    name: "search_catalogue",
    status: "error" as const,
    code: "timeout",
    durationMs: 1234,
    input: { query: "cargador negro" },
    resultCount: 3,
  };

  it("gives the admin the summary, the internal name and the details", () => {
    expect(toolItem(recorded, { admin: true, locale: "es", texts: es })).toEqual({
      kind: "tool",
      id: "tc_1",
      summary: "No pudo buscar en el catálogo: “cargador negro”",
      name: "search_catalogue",
      duration: "1,2 s",
      ok: false,
      details: toolDetails(recorded),
    });
  });

  it("gives a client user the summary alone: no name, no details, nothing of the JSON", () => {
    const item = toolItem(recorded, { admin: false, locale: "es", texts: es });
    expect(item).toEqual({ kind: "tool", id: "tc_1", summary: "No pudo buscar en el catálogo: “cargador negro”", duration: "1,2 s", ok: false });
    expect(item).not.toHaveProperty("name");
    expect(item).not.toHaveProperty("details");
    // Whatever serialises the item (props of a client component, the RSC payload) carries none of these either.
    const json = JSON.stringify(item);
    for (const secret of ["search_catalogue", "timeout", "resultCount", '"input"', '"results"']) expect(json).not.toContain(secret);
  });

  it("keeps an external tool's name out of a client's item", () => {
    const item = toolItem({ ...recorded, name: "registrar_contacto", status: "ok" }, { admin: false, locale: "en", texts: en });
    expect(item).toMatchObject({ summary: "Used an external tool", ok: true });
    expect(JSON.stringify(item)).not.toContain("registrar_contacto");
  });
});
