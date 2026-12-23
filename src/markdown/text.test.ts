import { describe, expect, it } from "vitest";

import { markdownExcerpt, markdownText } from "./text";

describe("markdownText", () => {
  it("drops the markers and keeps what a reader sees", () => {
    expect(markdownText("Respuesta **4** y *algo*, `code`.")).toBe("Respuesta 4 y algo, code.");
    expect(markdownText("Ver [la guía](https://example.com/g).")).toBe("Ver la guía.");
  });

  it("separates the items of a list, and a paragraph from the list that follows it", () => {
    expect(markdownText("Lista:\n\n1. uno\n2. dos")).toBe("Lista: uno; dos");
    expect(markdownText("La tarifa cuesta 0,12 €/kWh:\n\n- Sin permanencia\n- Factura en un solo recibo\n\nVerla en [la web](https://example.com/t).")).toBe(
      "La tarifa cuesta 0,12 €/kWh: Sin permanencia; Factura en un solo recibo; Verla en la web.",
    );
  });

  it("does not add a semicolon after an item that already ends in punctuation, or after the last one", () => {
    expect(markdownText("- Uno.\n- ¿Dos?\n- Tres;\n- Cuatro")).toBe("Uno. ¿Dos? Tres; Cuatro");
    expect(markdownText("- solo uno")).toBe("solo uno");
  });

  it("keeps the numbers of a list that are not just 1, 2, 3", () => {
    expect(markdownText("31. Dezember 2026: geschlossen")).toBe("31. Dezember 2026: geschlossen");
    expect(markdownText("Zu:\n24. Dezember\n31. Dezember")).toBe("Zu: 24. Dezember; 31. Dezember");
    expect(markdownText("24. Dezember: zu\n25. Dezember: zu\n26. Dezember: offen")).toBe("24. Dezember: zu; 25. Dezember: zu; 26. Dezember: offen");
    expect(markdownText("1. Januar: zu\n6. Januar: zu\n7. Januar: offen")).toBe("1. Januar: zu; 6. Januar: zu; 7. Januar: offen");
    expect(markdownText("1. Abre\n   - pulsa A\n2. Reinicia\n3. Fin\n4. ")).toBe("1. Abre; pulsa A; 2. Reinicia; 3. Fin");
    expect(markdownText("- a\n\n7. ")).toBe("a");
  });

  it("writes the 1 of a list that a later one goes on from, and only then", () => {
    const steps = "Sigue estos pasos:\n1. Abre la caja\n   - Quita el precinto\n   - Guarda el manual\n2. Conecta el cable:\n```\nusb-c\n```\n3. Pulsa el botón verde";
    expect(markdownText(steps)).toBe(
      "Sigue estos pasos: 1. Abre la caja; Quita el precinto; Guarda el manual; 2. Conecta el cable: usb-c 3. Pulsa el botón verde",
    );
    expect(markdownText("1. a\n2. b\n- x\n3. c")).toBe("1. a; 2. b; x; 3. c");
    // A list that starts again at 1 goes on from nothing.
    expect(markdownText("1. a\n2. b\n\nLuego:\n1. c\n- x\n2. d\n\nAl final:\n1. e\n2. f")).toBe("a; b; Luego: 1. c; x; 2. d; Al final: e; f");
  });

  it("numbers an answer of many split lists in linear time", () => {
    const start = performance.now();
    expect(markdownText("1. a\n- x\n".repeat(20_000) + "2. b").endsWith("a; x; 1. a; x; 2. b")).toBe(true);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("keeps the code written between three backticks on one line", () => {
    expect(markdownText("Tu código:\n```ABC123```\nÚsalo **hoy**.")).toBe("Tu código: ABC123 Úsalo hoy.");
  });

  it("reads a table as its cells separated by dots, with no delimiter row, and its rows like list items", () => {
    expect(markdownText("| Ref | Price |\n|---|--:|\n| A1 | **10** € |\n| B2 | 20 € |")).toBe("Ref · Price; A1 · 10 €; B2 · 20 €");
    expect(markdownText("Prices:\n\n| Ref | Price |\n|---|---|\n| A1 | 10 |\n\nAsk us.")).toBe("Prices: Ref · Price; A1 · 10; Ask us.");
    expect(markdownText("| Ref | Price |\n|---|---|")).toBe("Ref · Price");
    expect(markdownText("| Ref | Price |\n|---|---|\n| A1 |")).toBe("Ref · Price; A1 ·");
  });

  it("reads a table under a list item without gluing it to the item or doubling the separator", () => {
    expect(markdownText("1. Option\n   | a | b |\n   |---|---|\n   | 1 | 2 |\n2. Next")).toBe("Option a · b; 1 · 2; Next");
  });

  it("reads a long run of spaces in linear time", () => {
    const start = performance.now();
    expect(markdownText("- a" + " ".repeat(200_000) + "b\n- c" + " ".repeat(200_000))).toBe("a b; c");
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("keeps the markers of a text that the input itself wrote as an item separator", () => {
    expect(markdownText("Escribo <item-end> a mano")).toBe("Escribo <item-end> a mano");
  });

  it("gives back the input's own angle brackets as text, not as tags", () => {
    expect(markdownText("<b>x</b> & <script>alert(1)</script>")).toBe("<b>x</b> & <script>alert(1)</script>");
  });

  it("is empty when nothing readable is left", () => {
    expect(markdownText("```\n```")).toBe("");
  });

  it("copes with an excerpt cut in the middle of the markup, or of a list", () => {
    expect(markdownText("Las **brocas para horm")).toBe("Las **brocas para horm");
    expect(markdownText("- uno\n- dos\n- tr")).toBe("uno; dos; tr");
    expect(markdownText("- uno\n- ")).toBe("uno");
  });

  it("never makes an excerpt cut at 200 characters longer: a separator is shorter than the marker it replaces", () => {
    const list = Array.from({ length: 80 }, (_, i) => `- a${i}`).join("\n");
    for (const length of [199, 200, 201]) {
      const cut = list.slice(0, length);
      expect(markdownText(cut).length).toBeLessThanOrEqual(cut.length);
    }
  });
});

describe("markdownExcerpt", () => {
  it.each([
    ["In aluminium. ![Black LED do", "In aluminium. Black LED do"],
    ["In aluminium. ![Black LED]", "In aluminium. Black LED"],
    ["In aluminium. ![Black LED](https://www.exam", "In aluminium. Black LED"],
    ["See [the data sh", "See the data sh"],
    ["See [the data sheet](htt", "See the data sheet"],
    ["See [the sheet](https://a.example/b) and [more](https://", "See the sheet and more"],
    ["A whole one ![Lamp](https://a.example/b.png)", "A whole one Lamp"],
    ["Sizes [cm]", "Sizes [cm]"],
  ])("reads %j, cut there, without loose markup", (input, expected) => {
    expect(markdownExcerpt(input)).toBe(expected);
  });

  it("reads a run of open brackets in linear time", () => {
    const start = performance.now();
    markdownExcerpt("[".repeat(100_000));
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
