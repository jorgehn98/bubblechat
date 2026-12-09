import { describe, expect, it } from "vitest";

import type { ConversationUsage } from "@/cores/models";

import { conversationsHref, costText, dayParam, durationText, idParam, mergeByTime, noticesOf, toolDetails } from "./_view";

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
  // Only the fields noticesOf reads; the rest of LangTexts is irrelevant here.
  const texts = { es: lang("es"), en: lang("en") } as unknown as Parameters<typeof noticesOf>[0]["texts"];

  it("uses the conversation's language, matched by its primary subtag", () => {
    expect(noticesOf({ languages: ["es", "en"], texts }, "en")).toEqual(lang("en"));
    expect(noticesOf({ languages: ["es", "en"], texts }, "en-GB")).toEqual(lang("en"));
  });

  it("falls back to the appearance's first language", () => {
    expect(noticesOf({ languages: ["en", "es"], texts }, "fr")).toEqual(lang("en"));
    expect(noticesOf({ languages: ["es"], texts }, "en")).toEqual(lang("es"));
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

  it("keeps a falsy input that was recorded", () => {
    expect(toolDetails({ input: 0, resultCount: null, code: null })).toBe('{\n  "input": 0\n}');
  });
});

const at = (second: number, label: string) => ({ at: new Date(second * 1000), label });

describe("mergeByTime", () => {
  it("interleaves two ordered lists and puts the first list's entry first on a tie", () => {
    const messages = [at(1, "m1"), at(5, "m2"), at(5, "m3")];
    const calls = [at(2, "c1"), at(5, "c2"), at(9, "c3")];
    expect(mergeByTime(messages, calls).map((entry) => entry.label)).toEqual(["m1", "c1", "m2", "m3", "c2", "c3"]);
    expect(mergeByTime(messages, [])).toEqual(messages);
    expect(mergeByTime([], calls)).toEqual(calls);
  });
});
