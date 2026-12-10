import { describe, expect, it } from "vitest";

import { containsPattern } from "./like";

describe("containsPattern", () => {
  it("escapes the LIKE wildcards and the escape character", () => {
    expect(containsPattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });
});