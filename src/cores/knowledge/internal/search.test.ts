import { describe, expect, it } from "vitest";

import { anyWordQuery } from "./search";

describe("anyWordQuery", () => {
  it("joins the distinct meaningful words with or, in order", () => {
    expect(anyWordQuery("how long does shipping to the canary islands take and shipping cost")).toBe("long or shipping or canary or islands or take or cost");
    expect(anyWordQuery("cuanto tarda un envio a canarias")).toBe("tarda or envio or canarias");
  });

  it("keeps a short token that holds a digit and drops other short ones", () => {
    expect(anyWordQuery("zx-4410 of f2 ab")).toBe("4410 or f2");
  });

  it("leaves only letters and digits, so nothing typed can be a tsquery operator", () => {
    expect(anyWordQuery('warranty | & ! (x) :* <-> "boots" -returns')).toBe("warranty or boots or returns");
  });

  it("cuts a long question to its first 12 words", () => {
    const words = Array.from({ length: 20 }, (_, index) => `word${index}`);
    expect(anyWordQuery(words.join(" "))?.split(" or ")).toEqual(words.slice(0, 12));
  });

  it("is null when nothing meaningful is left, so the all-words query stays", () => {
    expect(anyWordQuery("a de el the")).toBeNull();
    expect(anyWordQuery("!!!")).toBeNull();
  });
});
