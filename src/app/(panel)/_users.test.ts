import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { shownOf } from "./_users";

describe("shownOf", () => {
  it("counts the users while the list holds them all", () => {
    expect(shownOf("es", dictionary("es").clients, 3, 3)).toBe("3 usuarios");
    expect(shownOf("en", dictionary("en").clients, 1, 1)).toBe("1 user");
  });

  it("says the list is cut when there are more users than it shows", () => {
    expect(shownOf("es", dictionary("es").clients, 100, 1240)).toBe("Mostrando 100 de 1240");
    expect(shownOf("en", dictionary("en").clients, 100, 1240)).toBe("Showing 100 of 1,240");
  });
});
