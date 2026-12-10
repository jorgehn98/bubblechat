import { describe, expect, it } from "vitest";

import { csvDownloadHeaders, delimiterFor } from "./_export";

describe("csvDownloadHeaders", () => {
  it("serves the file as a private, uncached attachment", () => {
    expect(csvDownloadHeaders("catalogue-faro.csv")).toEqual({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="catalogue-faro.csv"',
      "Cache-Control": "private, no-store",
    });
  });

  it("keeps the file name a plain token, whatever the core hands over", () => {
    const disposition = csvDownloadHeaders('a"b\r\nSet-Cookie: x=1;ñ.csv')["Content-Disposition"];
    expect(disposition).toBe('attachment; filename="a_b__Set-Cookie__x_1__.csv"');
    expect(csvDownloadHeaders("")["Content-Disposition"]).toBe('attachment; filename="catalogue.csv"');
  });
});

describe("delimiterFor", () => {
  it("is the semicolon Spanish spreadsheets read, and the comma elsewhere", () => {
    expect(delimiterFor("es")).toBe(";");
    expect(delimiterFor("en")).toBe(",");
  });
});
