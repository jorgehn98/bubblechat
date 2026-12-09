import { describe, expect, it } from "vitest";

import { markdownText } from "./text";

describe("markdownText", () => {
  it("drops the markers and keeps what a reader sees", () => {
    expect(markdownText("Respuesta **4** y *algo*, `code`.")).toBe("Respuesta 4 y algo, code.");
    expect(markdownText("Lista:\n\n1. uno\n2. dos")).toBe("Lista: uno dos");
    expect(markdownText("Ver [la guía](https://example.com/g).")).toBe("Ver la guía.");
  });

  it("gives back the input's own angle brackets as text, not as tags", () => {
    expect(markdownText("<b>x</b> & <script>alert(1)</script>")).toBe("<b>x</b> & <script>alert(1)</script>");
  });

  it("is empty when nothing readable is left", () => {
    expect(markdownText("```\n```")).toBe("");
  });

  it("copes with an excerpt cut in the middle of the markup", () => {
    expect(markdownText("Las **brocas para horm")).toBe("Las **brocas para horm");
  });
});
