import { describe, expect, it } from "vitest";

import type { ConversationUsage } from "@/cores/models";

import { conversationsHref, costText, dayParam, idParam, noticesOf } from "./_view";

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
