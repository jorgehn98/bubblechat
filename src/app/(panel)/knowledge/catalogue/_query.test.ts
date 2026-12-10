import { describe, expect, it } from "vitest";

import { catalogueHref, cursorParam, fileErrorParam, importHref, lineParam, offsetParam, problemParam, rowParam, searchParam, withNotice } from "./_query";

const BOT = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const ROW = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

describe("catalogueHref", () => {
  it("keeps the bot and only the query that has a value", () => {
    expect(catalogueHref({ bot: BOT })).toBe(`/knowledge/catalogue?bot=${BOT}`);
    expect(catalogueHref({ bot: BOT, q: "casco urbano", cursor: "abc", row: "new" })).toBe(`/knowledge/catalogue?bot=${BOT}&q=casco+urbano&cursor=abc&row=new`);
    expect(catalogueHref({ bot: BOT, q: "", cursor: undefined })).toBe(`/knowledge/catalogue?bot=${BOT}`);
  });

  it("encodes what a search can hold, so the link stays one path", () => {
    expect(catalogueHref({ bot: BOT, q: "a&b=c#d" })).toBe(`/knowledge/catalogue?bot=${BOT}&q=a%26b%3Dc%23d`);
  });
});

describe("importHref and withNotice", () => {
  it("builds the file step, the step of one import and a refused file", () => {
    expect(importHref({ bot: BOT })).toBe(`/knowledge/catalogue/import?bot=${BOT}`);
    expect(importHref({ bot: BOT, importId: ROW })).toBe(`/knowledge/catalogue/import?bot=${BOT}&import=${ROW}`);
    expect(importHref({ bot: BOT, error: "cell_too_long", line: 12 })).toBe(`/knowledge/catalogue/import?bot=${BOT}&error=cell_too_long&line=12`);
    // Line 0 is a whole-file problem: no line.
    expect(importHref({ bot: BOT, error: "empty_file", line: 0 })).toBe(`/knowledge/catalogue/import?bot=${BOT}&error=empty_file`);
  });

  it("adds a notice to a page with or without a query", () => {
    expect(withNotice("/knowledge/catalogue?bot=x", { done: "row_saved" })).toBe("/knowledge/catalogue?bot=x&done=row_saved");
    expect(withNotice("/knowledge/catalogue", { problem: "not_found" })).toBe("/knowledge/catalogue?problem=not_found");
  });
});

describe("parameters from the URL", () => {
  it("cuts a search and a cursor to the lengths the core accepts, and drops empty ones", () => {
    expect(searchParam("  casco  ")).toBe("casco");
    expect(searchParam("x".repeat(500))).toHaveLength(200);
    expect(searchParam("   ")).toBeUndefined();
    expect(cursorParam("y".repeat(900))).toHaveLength(512);
    expect(cursorParam(undefined)).toBeUndefined();
  });

  it("takes a count of rows as the offset of a page, and nothing else", () => {
    expect(offsetParam("50")).toBe(50);
    expect(offsetParam("0")).toBe(0);
    for (const bad of [undefined, "", "-50", "1.5", "5e3", "05", "1234567890", "abc"]) expect(offsetParam(bad)).toBe(0);
  });

  it("keeps the offset in the link of a later page and leaves it out of the first", () => {
    expect(catalogueHref({ bot: BOT, cursor: "abc", offset: 50 })).toBe(`/knowledge/catalogue?bot=${BOT}&cursor=abc&offset=50`);
    expect(catalogueHref({ bot: BOT, offset: 0 })).toBe(`/knowledge/catalogue?bot=${BOT}`);
  });

  it("takes only `new` or a uuid as a row", () => {
    expect(rowParam("new")).toBe("new");
    expect(rowParam(ROW)).toBe(ROW);
    expect(rowParam("../../etc")).toBeUndefined();
    expect(rowParam("")).toBeUndefined();
  });

  it("shows only the file errors the core can raise", () => {
    expect(fileErrorParam("bad_encoding")).toBe("bad_encoding");
    expect(fileErrorParam("unterminated_quote")).toBe("unterminated_quote");
    // The old code nothing raises any more, an inherited key and a free text.
    expect(fileErrorParam("no_header")).toBeUndefined();
    expect(fileErrorParam("constructor")).toBeUndefined();
    expect(fileErrorParam("<script>")).toBeUndefined();
  });

  it("takes a line only as a positive integer of at most nine digits", () => {
    expect(lineParam("3311")).toBe(3311);
    expect(lineParam("0")).toBeUndefined();
    expect(lineParam("-4")).toBeUndefined();
    expect(lineParam("1e3")).toBeUndefined();
    expect(lineParam("1234567890")).toBeUndefined();
  });

  it("takes a notice code only when it is shaped like one", () => {
    expect(problemParam("import_blocked")).toBe("import_blocked");
    expect(problemParam("Not Found")).toBeUndefined();
    expect(problemParam("a".repeat(41))).toBeUndefined();
  });
});
