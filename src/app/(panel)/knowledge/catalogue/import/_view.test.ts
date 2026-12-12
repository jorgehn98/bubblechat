import { describe, expect, it } from "vitest";

import type { ImportPreview } from "@/cores/catalogue";
import { dictionary } from "@/platform/i18n";
import type { FormAction } from "@/ui/templates/form-action";

import { defaultList, importState, importTexts, listCounts, listParam, type ListsView } from "./_view";

const options: FormAction = () => {};
const apply: FormAction = () => {};
const retry: FormAction = () => {};
const actions = { options, apply, retry };

/** A re-import of a catalogue of 7,032 rows: 1,406 changed, 5,573 as they were, 53 not in the file. */
function preview(over: Partial<ImportPreview> = {}): ImportPreview {
  return {
    importId: "imp-1",
    botId: "bot-1",
    status: "prepared",
    stale: null,
    file: { name: "catalogo.csv", encoding: "windows-1252", delimiter: ";", lines: 7_164, columns: 8 },
    fileColumns: ["referencia", "nombre"],
    options: { refColumn: "referencia", deleteMissingRows: false, removeMissingColumns: false },
    refColumnLocked: true,
    counts: { inserted: 182, updated: 1_406, unchanged: 5_573, deleted: 0, ignored: 3 },
    ignoredLines: [14, 208],
    shortLines: [],
    shortLineCount: 0,
    newColumns: ["garantia"],
    missingColumns: ["precio_coste"],
    currentRows: 7_032,
    largeDelete: null,
    errors: [],
    errorCount: 0,
    exceedsSizeLimit: false,
    sample: { columns: ["referencia"], rows: [["A-1"]] },
    proposedRoles: null,
    result: null,
    ...over,
  };
}

const en = dictionary("en");
const es = dictionary("es");
const state = (p: ImportPreview | null, m = en, locale: "en" | "es" = "en") => importState(p, locale, m, actions);

describe("importState: which step the import in the URL is in", () => {
  it("is an expired preview, without a retry, when the import is gone or older than an hour", () => {
    expect(state(null)).toEqual({ step: "stale", reason: "expired" });
    expect(state(preview({ stale: "expired" }))).toEqual({ step: "stale", reason: "expired" });
  });

  it("offers to recompute a preview the catalogue moved away from", () => {
    expect(state(preview({ stale: "changed" }))).toEqual({ step: "stale", reason: "changed", retryAction: retry });
  });

  it("shows the result of an applied import with its counts and how long it took", () => {
    const applied = preview({
      status: "applied",
      result: { counts: { inserted: 1, updated: 2, unchanged: 3, deleted: 4, ignored: 5 }, durationMs: 4_200, appliedAt: new Date(0) },
    });
    expect(state(applied)).toEqual({
      step: "result",
      counts: { inserted: "1", updated: "2", unchanged: "3", deleted: "4", ignored: "5" },
      duration: "4.2 sec",
    });
  });

  it("does not show a result that the core did not give", () => {
    expect(state(preview({ status: "applied", result: null }))).toEqual({ step: "stale", reason: "expired" });
  });
});

describe("importState: the preview", () => {
  it("formats the file and the counts, and says how many catalogue rows the file leaves out", () => {
    const shown = state(preview());
    expect(shown).toMatchObject({
      step: "preview",
      importId: "imp-1",
      file: { name: "catalogo.csv", encoding: "Windows-1252", separator: "Semicolon (;)", lines: "7,164", columns: "8" },
      counts: { inserted: "182", updated: "1,406", unchanged: "5,573", deleted: "0", ignored: "3" },
      refColumn: "referencia",
      deleteAbsent: false,
      removeMissingColumns: false,
      newColumns: ["garantia"],
      missingColumns: ["precio_coste"],
      optionsAction: options,
      applyAction: apply,
    });
    // 7,032 − 1,406 − 5,573 = 53 rows of the catalogue that the file does not have.
    expect(shown).toMatchObject({
      notes: {
        deleted: "53 catalogue rows are not in the file. Tick “Delete the rows not in the file” to remove them",
        ignored: "Lines 14, 208 and 1 more",
      },
    });
    expect(shown).toHaveProperty("largeDelete", undefined);
  });

  it("lists every ignored line when the core gave them all, in the language's way", () => {
    const shown = state(preview({ counts: { ...preview().counts, ignored: 3 }, ignoredLines: [14, 208, 3_311] }), es, "es");
    expect(shown).toMatchObject({ notes: { ignored: "Líneas 14, 208 y 3311" } });
  });

  it("says nothing about absent rows when they are being deleted anyway, or when there are none", () => {
    const deleting = state(preview({ options: { ...preview().options, deleteMissingRows: true }, counts: { ...preview().counts, deleted: 53 } }));
    expect(deleting).not.toHaveProperty("notes.deleted");
    const complete = state(preview({ counts: { ...preview().counts, updated: 1_459, unchanged: 5_573 } }));
    expect(complete).not.toHaveProperty("notes.deleted");
  });

  it("asks for the confirmation above 30 % of deletions, with the share as the language writes it", () => {
    const large = preview({
      options: { refColumn: "referencia", deleteMissingRows: true, removeMissingColumns: false },
      counts: { inserted: 12, updated: 2_110, unchanged: 2_500, deleted: 2_422, ignored: 0 },
      ignoredLines: [],
      largeDelete: { count: 2_422, percent: 34 },
    });
    expect(state(large)).toMatchObject({
      deleteAbsent: true,
      largeDelete: { count: "2,422", percent: "34%" },
      notes: { deleted: "34% of the catalogue's rows" },
    });
    expect(state(large, es, "es")).toMatchObject({ largeDelete: { count: "2422", percent: "34\u00a0%" } });
  });

  it("lists the lines that block, with the other lines of a repeated reference, and how many are not shown", () => {
    const blocked = preview({
      errors: [
        { line: 412, code: "duplicate_ref", ref: "EBIKE-KIT-250", lines: [412, 3_120, 5_007] },
        { line: 6_250, code: "ref_too_long" },
        { line: 6_300, code: "column_count" },
      ],
      errorCount: 7,
    });
    expect(state(blocked)).toMatchObject({
      errors: [
        { line: "412", code: "duplicate_ref", ref: "EBIKE-KIT-250", lines: "3,120 and 5,007" },
        { line: "6,250", code: "ref_too_long" },
        { line: "6,300", code: "column_count" },
      ],
      moreErrors: "4",
    });
    expect(state(preview())).toMatchObject({ errors: [] });
    expect(state(preview())).toHaveProperty("moreErrors", undefined);
  });

  it("words a reference repeated on one other line in the singular", () => {
    const twice = preview({ errors: [{ line: 2, code: "duplicate_ref", ref: "A-1", lines: [2, 3] }], errorCount: 1 });
    expect(state(twice)).toMatchObject({ errors: [{ line: "2", code: "duplicate_ref", lines: "3", oneOtherLine: true }] });
    const thrice = preview({ errors: [{ line: 2, code: "duplicate_ref", ref: "A-1", lines: [2, 3, 4] }], errorCount: 1 });
    expect(state(thrice)).toMatchObject({ errors: [{ lines: "3 and 4", oneOtherLine: false }] });
  });
});

describe("importState: lines with fewer cells", () => {
  it("warns how many there are and which, in the language's way, and blocks nothing", () => {
    const short = state(preview({ shortLines: [2, 5], shortLineCount: 2 }), es, "es");
    expect(short).toMatchObject({
      shortNotice: "2 líneas tienen menos celdas que la cabecera: las columnas que les faltan quedarán vacías. No bloquean la importación. Líneas 2 y 5.",
      errors: [],
    });
    expect(short).toHaveProperty("blockedNotice", undefined);
    expect(state(preview({ shortLines: [2], shortLineCount: 3 }))).toMatchObject({
      shortNotice: "3 lines have fewer cells than the header: the columns they lack will be left empty. They do not block the import. Lines 2 and 2 more.",
    });
    expect(state(preview())).toHaveProperty("shortNotice", undefined);
  });
});

describe("importState: the size limit", () => {
  it("blocks applying with a notice only when the data would pass its limit", () => {
    expect(state(preview())).toHaveProperty("blockedNotice", undefined);
  });

  it("blocks applying with the size notice when the data would pass its limit", () => {
    expect(state(preview({ exceedsSizeLimit: true }))).toMatchObject({
      blockedNotice: "With this import the catalogue's data would pass 80 MB, so it cannot be applied. Remove columns from the file, upload fewer rows or delete catalogue rows first.",
    });
  });
});

describe("importTexts", () => {
  it("says how many of the file's rows the sample shows", () => {
    expect(importTexts(en, "en", preview()).preview.sampleMeta).toBe("1 of 7,164");
  });

  it("leaves the texts as they are without a preview", () => {
    expect(importTexts(en, "en", null)).toBe(en.catalogue.import.texts);
  });
});

const href: ListsView["href"] = (list, at) => `/i?list=${list}${at ? `&after=${at.cursor}&offset=${at.offset}` : ""}`;

describe("the lists of lines of a preview", () => {
  const withLines = preview({ counts: { inserted: 45, updated: 0, unchanged: 5, deleted: 0, ignored: 2 }, errorCount: 0 });

  it("takes a list from the URL only if it is one of the five, and opens the lines that block, else the first list that has lines", () => {
    expect(["errors", "deleted", "unchanged", "", undefined, "__proto__"].map((value) => listParam(value))).toEqual(["errors", "deleted", undefined, undefined, undefined, undefined]);
    expect(listCounts(withLines)).toEqual({ inserted: 45, updated: 0, deleted: 0, ignored: 2, errors: 0 });
    expect(defaultList(withLines)).toBe("inserted");
    expect(defaultList(preview({ counts: { inserted: 0, updated: 0, unchanged: 9, deleted: 0, ignored: 0 } }))).toBeUndefined();
    expect(defaultList(preview({ errorCount: 3 }))).toBe("errors");
  });

  const lines = (view: ListsView) => {
    const shown = importState(withLines, "en", en, actions, view);
    if (shown.step !== "preview") throw new Error("not a preview");
    return shown.lines;
  };

  it("labels a tab with its count, marks the current one, and says which lines the page shows and where the next starts", () => {
    const page = { kind: "inserted" as const, items: Array.from({ length: 20 }, (_, i) => ({ line: 22 + i, ref: `R-${22 + i}`, cells: [`R-${22 + i}`, "x"] })), next: "41" };
    const shown = lines({ kind: "inserted", page, offset: 20, href });
    expect(shown?.tabs.map((tab) => [tab.label, tab.current])).toEqual([
      ["Inserted (45)", true],
      ["Updated (0)", false],
      ["Deleted (0)", false],
      ["Ignored (2)", false],
      ["With errors (0)", false],
    ]);
    expect(shown?.pagination).toEqual({ status: "21–40 of 45", first: "/i?list=inserted", next: "/i?list=inserted&after=41&offset=40" });
    expect(shown?.rows[0]).toMatchObject({ line: "22", ref: "R-22", cells: ["R-22", "x"] });
    expect(shown?.columns).toEqual(["referencia", "nombre"]);
  });

  it("has no previous page on the first one and no next on the last, and words the lines that block", () => {
    const page = {
      kind: "errors" as const,
      items: [
        { line: 12, ref: "DUP", cells: [], code: "duplicate_ref" as const, lines: [12, 30] },
        { line: 12, ref: "", cells: [], code: "column_count" as const },
      ],
      next: null,
    };
    const shown = lines({ kind: "errors", page, offset: 0, href });
    expect(shown?.pagination).toEqual({ status: "1–2 of 0", first: undefined, next: undefined });
    expect(shown?.rows.map((row) => row.problem)).toEqual(["The reference DUP repeats (other line: 30).", "It has more cells than the header."]);
    // The same line heads two entries: their keys differ.
    expect(new Set(shown?.rows.map((row) => row.key)).size).toBe(2);
  });
});

describe("importState: the roles a first import proposes", () => {
  it("names the column of each role and the listed ones, leaves out a role no column got, and shows nothing on a later import", () => {
    const first = state(preview({ proposedRoles: { name: "nombre", price: null, category: "familia", listed: ["nombre", "familia"] } }));
    expect(first).toMatchObject({ step: "preview", roles: { name: "nombre", category: "familia", listed: ["nombre", "familia"] } });
    expect((first as { roles: object }).roles).not.toHaveProperty("price");
    expect(state(preview())).toMatchObject({ step: "preview", roles: undefined });
  });
});
