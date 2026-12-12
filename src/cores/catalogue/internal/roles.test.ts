import { describe, expect, it } from "vitest";

import { derivedOf, effectiveColumns, needsRoles, proposeRoles } from "./roles";
import type { CatalogueColumn } from "./types";

const columns = (...keys: string[]): CatalogueColumn[] => keys.map((key) => ({ key, label: key, agentVisible: true, searchable: true }));
const summary = (proposed: CatalogueColumn[]) => proposed.map(({ key, inList, role }) => `${key}${inList ? "+" : ""}${role ? `:${role}` : ""}`);

describe("proposeRoles", () => {
  it("finds the name, the price and the category by their headers, and lists them with the reference", () => {
    const proposed = proposeRoles(columns("Referencia", "Descripción", "Precio de coste", "Categoría", "Nombre", "PVP", "Marca", "Peso"), "Referencia");
    expect(summary(proposed)).toEqual(["Referencia+", "Descripción", "Precio de coste", "Categoría+:category", "Nombre+:name", "PVP+:price", "Marca+", "Peso"]);
  });

  it("reads English headers and prefers a category to a subcategory", () => {
    const proposed = proposeRoles(columns("sku", "Subcategory", "Product name", "Unit price", "Category", "Stock"), "sku");
    expect(summary(proposed)).toEqual(["sku+", "Subcategory", "Product name+:name", "Unit price+:price", "Category+:category", "Stock+"]);
  });

  it("lists the first column without a name column, and never gives a role to a hidden one", () => {
    const hidden = columns("code", "Precio", "Detalle", "Notas").map((column) => (column.key === "Precio" ? { ...column, agentVisible: false } : column));
    expect(summary(proposeRoles(hidden, "code"))).toEqual(["code+", "Precio", "Detalle+", "Notas"]);
  });
});

describe("effectiveColumns and needsRoles", () => {
  it("proposes the listed columns of an old catalogue without its roles, and leaves a catalogue with roles alone", () => {
    const old = columns("sku", "Nombre", "Precio");
    expect(needsRoles(old)).toBe(true);
    expect(summary(effectiveColumns(old, "sku"))).toEqual(["sku+", "Nombre+", "Precio+"]);
    const assigned = proposeRoles(old, "sku");
    expect(needsRoles(assigned)).toBe(false);
    expect(effectiveColumns(assigned, "sku")).toEqual(assigned);
    expect(needsRoles([])).toBe(false);
  });
});

describe("derivedOf", () => {
  it("reads the price and folds the category, and has neither without a value", () => {
    expect(derivedOf({ p: "1.234,50 €", c: "Iluminación / Lámparas" }, { price: "p", category: "c" })).toEqual({ price: "1234.5", categoryNorm: "iluminacion / lamparas" });
    expect(derivedOf({ p: "Consultar" }, { price: "p", category: "c" })).toEqual({ price: null, categoryNorm: null });
    expect(derivedOf({ p: "9" }, {})).toEqual({ price: null, categoryNorm: null });
  });
});