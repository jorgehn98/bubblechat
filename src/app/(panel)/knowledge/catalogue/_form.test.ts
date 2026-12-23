import { describe, expect, it } from "vitest";

import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

import { columnsInput, describeKeyedErrors, importOptions, problemOf, rowValues } from "./_form";

const m = dictionary("en");

function form(entries: Array<[string, string | Blob]>): FormData {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}

describe("rowValues", () => {
  it("reads the `col.<key>` fields by their key, whole, and nothing else", () => {
    const values = rowValues(
      form([
        ["col.referencia", "EBIKE-KIT"],
        ["col.precio.sin.iva", "38,50"],
        ["col.notas", ""],
        // The editor also posts the row, but the page binds it; a file is not a cell.
        ["rowId", "someone-elses"],
        ["col.adjunto", new File(["x"], "x.txt")],
        ["bot", "another"],
      ]),
    );
    expect(values).toEqual({ referencia: "EBIKE-KIT", "precio.sin.iva": "38,50", notas: "" });
  });

  it("gives the line breaks of a cell back as they are stored, not as a form sends them", () => {
    expect(rowValues(form([["col.tallas", "S: 10\r\nM: 5\rL: 1\nXL: 0"]]))).toEqual({ tallas: "S: 10\nM: 5\nL: 1\nXL: 0" });
  });

  it("takes a key that is not encoded as it comes, for the core to accept or refuse", () => {
    expect(rowValues(form([["col.100% lana", "x"]]))).toEqual({ "100% lana": "x" });
  });

  it("keeps a key such as __proto__ as data, not as a prototype", () => {
    const values = rowValues(form([["col.__proto__", "x"]]));
    expect(Object.getPrototypeOf(values)).toBe(Object.prototype);
    expect(Object.keys(values)).toEqual(["__proto__"]);
  });
});

describe("columnsInput", () => {
  const posted = form([
    ["key", "referencia"],
    ["label.referencia", "Referencia"],
    ["key", "nombre"],
    ["label.nombre", "Nombre"],
    ["key", "precio_coste"],
    ["label.precio_coste", "Coste"],
    ["key", "notas"],
    ["label.notas", "Notas"],
    // The reference's boxes are disabled, so they are not posted.
    ["agentVisible", "nombre"],
    ["searchable", "nombre"],
    ["searchable", "notas"],
    ["inList", "nombre"],
    ["role.name", "nombre"],
    ["role.price", "precio_coste"],
    // A role on the reference is never taken: it has none.
    ["role.category", "referencia"],
    ["remove", "notas"],
    ["confirmRemove", "on"],
  ]);

  it("keeps the display order, reads the ticked keys and the roles, and forces the reference visible, searchable and listed", () => {
    expect(columnsInput(posted, "referencia")).toEqual({
      columns: [
        { key: "referencia", label: "Referencia", agentVisible: true, searchable: true, inList: true, role: null },
        { key: "nombre", label: "Nombre", agentVisible: true, searchable: true, inList: true, role: "name" },
        { key: "precio_coste", label: "Coste", agentVisible: false, searchable: false, inList: false, role: "price" },
        { key: "notas", label: "Notas", agentVisible: false, searchable: true, inList: false, role: null },
      ],
      remove: ["notas"],
      confirmRemove: true,
      twoRoles: [],
      roles: { name: "nombre", price: "precio_coste", category: "referencia" },
    });
  });

  it("names a column chosen in two role selectors instead of keeping one of the roles", () => {
    const twice = form([["key", "a"], ["label.a", "A"], ["key", "b"], ["label.b", "B"], ["role.name", "b"], ["role.price", "b"], ["role.category", ""]]);
    expect(columnsInput(twice, "a").twoRoles).toEqual(["b"]);
  });

  it("does not take a removal as confirmed without the box", () => {
    const input = columnsInput(form([["key", "a"], ["label.a", "A"], ["remove", "a"]]), "b");
    expect(input).toMatchObject({ remove: ["a"], confirmRemove: false });
  });
});

describe("importOptions", () => {
  it("reads the reference column and the ticked boxes", () => {
    expect(importOptions(form([["refColumn", "sku"], ["deleteAbsent", "on"]]))).toEqual({
      refColumn: "sku",
      deleteMissingRows: true,
      removeMissingColumns: false,
    });
    expect(importOptions(form([["refColumn", "sku"], ["removeMissingColumns", "on"]]))).toMatchObject({ deleteMissingRows: false, removeMissingColumns: true });
  });

  it("takes an unticked or absent box as off, and a missing reference as empty for the core to refuse", () => {
    expect(importOptions(form([]))).toEqual({ refColumn: "", deleteMissingRows: false, removeMissingColumns: false });
  });
});

describe("describeKeyedErrors", () => {
  const keys = new Set(["referencia", "precio.sin.iva"]);

  it("puts each error under its column, also when the key has dots", () => {
    const error = new InvalidInputError({ referencia: "duplicate_ref", "precio.sin.iva": "too_long" });
    expect(describeKeyedErrors(m, error, keys)).toEqual({
      fields: {
        referencia: "Another row already has this reference. Open it from the table to change it.",
        "precio.sin.iva": "It is too long: shorten it.",
      },
    });
  });

  it("reads `label.<key>` as the field of that column and sends the rest to the form", () => {
    const error = new InvalidInputError({ "label.precio.sin.iva": "required", remove: "confirm_required" });
    expect(describeKeyedErrors(m, error, keys, "label.")).toEqual({
      fields: { "precio.sin.iva": "Fill in this field." },
      form: "Tick the box to confirm that the values of the removed columns are deleted.",
    });
  });

  it("sends an error about a column that is not there to the form instead of losing it", () => {
    const error = new InvalidInputError({ ghost: "too_long" });
    expect(describeKeyedErrors(m, error, keys)).toEqual({ fields: {}, form: "It is too long: shorten it." });
  });

  it("describes a conflict as one form text, and leaves an unexpected error to the caller", () => {
    expect(describeKeyedErrors(m, new ConflictError("no_columns"), keys)).toEqual({
      fields: {},
      form: "The catalogue has no columns yet: import a CSV first.",
    });
    expect(describeKeyedErrors(m, new Error("db is down"), keys)).toBeNull();
  });
});

describe("problemOf", () => {
  it.each<[string, unknown, string | null]>([
    ["a missing bot or row", new NotFoundError(), "not_found"],
    ["a refused role", new ForbiddenError(), "forbidden"],
    ["a conflict, by its own code", new ConflictError("import_blocked"), "import_blocked"],
    ["a large delete that was not confirmed", new InvalidInputError({ confirmLargeDelete: "required" }), "confirm_delete"],
    ["a reference column that cannot be used", new InvalidInputError({ refColumn: "invalid" }), "ref_column_invalid"],
    ["any other invalid input", new InvalidInputError({ x: "invalid" }), "invalid_input"],
    ["an error nobody expects", new Error("boom"), null],
  ])("%s", (_, error, expected) => {
    expect(problemOf(error)).toBe(expected);
  });
});
