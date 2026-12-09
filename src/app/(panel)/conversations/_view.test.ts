import { describe, expect, it } from "vitest";

import type { ConversationUsage } from "@/cores/models";

import { conversationsHref, costText } from "./_view";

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
    expect(costText("en", usage("0.100000000001"), "≥ {cost}")).toBe("$0.10");
    expect(costText("en", usage("0.000012300000"), "≥ {cost}")).toBe("$0.000012");
    expect(costText("es", usage("1234.5"), "≥ {cost}")).toBe("1234,50\u00a0US$");
    // A double cannot hold this sum; the string path keeps its last digits.
    expect(costText("en", usage("999999.999999000000"), "≥ {cost}")).toBe("$999,999.999999");
  });

  it("marks a partial total with the pattern and has no text without a known cost", () => {
    expect(costText("en", usage("0.5", false), "≥ {cost}")).toBe("≥ $0.50");
    expect(costText("en", usage(null, false), "≥ {cost}")).toBeUndefined();
    expect(costText("en", undefined, "≥ {cost}")).toBeUndefined();
  });
});
