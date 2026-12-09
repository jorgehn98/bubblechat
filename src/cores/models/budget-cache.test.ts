import { beforeEach, describe, expect, it } from "vitest";

import { cacheDecision, cachedDecision, generationsOf, invalidateBot, invalidateClient, resetBudgetCache } from "./internal/budget-cache";

beforeEach(() => resetBudgetCache());

describe("budget cache", () => {
  it("stores a decision whose generations are still the current ones", () => {
    cacheDecision("cli_1", "bot_1", { allowed: true }, generationsOf("cli_1", "bot_1"));
    expect(cachedDecision("cli_1", "bot_1")).toEqual({ allowed: true });
  });

  it("drops a decision computed before its bot was invalidated", () => {
    const seen = generationsOf("cli_1", "bot_1");
    invalidateBot("bot_1");
    cacheDecision("cli_1", "bot_1", { allowed: true }, seen);
    expect(cachedDecision("cli_1", "bot_1")).toBeUndefined();
    // The next computation starts from the new generation and is kept.
    cacheDecision("cli_1", "bot_1", { allowed: false, reason: "cap" }, generationsOf("cli_1", "bot_1"));
    expect(cachedDecision("cli_1", "bot_1")).toEqual({ allowed: false, reason: "cap" });
  });

  it("drops a decision computed before its client was invalidated, and only that client's", () => {
    const [mine, other] = [generationsOf("cli_1", "bot_1"), generationsOf("cli_2", "bot_2")];
    invalidateClient("cli_1");
    cacheDecision("cli_1", "bot_1", { allowed: true }, mine);
    cacheDecision("cli_2", "bot_2", { allowed: true }, other);
    expect(cachedDecision("cli_1", "bot_1")).toBeUndefined();
    expect(cachedDecision("cli_2", "bot_2")).toEqual({ allowed: true });
  });
});
