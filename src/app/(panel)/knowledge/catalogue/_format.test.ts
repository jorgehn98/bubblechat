import { describe, expect, it } from "vitest";

import { countTexts, durationText, encodingName, listText, percentText, separatorName } from "./_format";

describe("percentText", () => {
  it("writes the share as each language does", () => {
    // Spanish puts a no-break space before the sign.
    expect(percentText("es", 34)).toBe("34\u00a0%");
    expect(percentText("en", 34)).toBe("34%");
    expect(percentText("en", 100)).toBe("100%");
  });
});

describe("durationText", () => {
  it("shows milliseconds under a second and seconds with a decimal after", () => {
    expect(durationText("en", 320)).toBe("320 ms");
    expect(durationText("en", 4200)).toBe("4.2 sec");
    expect(durationText("es", 4200)).toBe("4,2 s");
    expect(durationText("es", 320)).toBe("320 ms");
  });
});

describe("listText", () => {
  it("joins line numbers as the language does", () => {
    expect(listText("es", [14, 208, 3311])).toBe("14, 208 y 3311");
    expect(listText("en", [14, 208, 3311])).toBe("14, 208, and 3,311");
    expect(listText("en", [7])).toBe("7");
  });
});

describe("countTexts", () => {
  it("formats each count for the language", () => {
    expect(countTexts("es", { inserted: 182, updated: 1406, unchanged: 5573, deleted: 0, ignored: 3 })).toEqual({
      inserted: "182",
      updated: "1406",
      unchanged: "5573",
      deleted: "0",
      ignored: "3",
    });
    expect(countTexts("en", { inserted: 12000, updated: 0, unchanged: 0, deleted: 0, ignored: 0 }).inserted).toBe("12,000");
  });
});

describe("encoding and separator names", () => {
  it("names the encodings the way a spreadsheet does", () => {
    expect(encodingName("utf-8")).toBe("UTF-8");
    expect(encodingName("windows-1252")).toBe("Windows-1252");
  });

  it("names each separator from the dictionary", () => {
    const names = { comma: "Comma (,)", semicolon: "Semicolon (;)", tab: "Tab" };
    expect([",", ";", "\t"].map((d) => separatorName(names, d as "," | ";" | "\t"))).toEqual(["Comma (,)", "Semicolon (;)", "Tab"]);
  });
});
