import { foldText } from "./normalize";
import { parsePrice } from "./price";
import type { CatalogueColumn, ColumnRole, ProposedRoles } from "./types";

export const COLUMN_ROLES = ["name", "price", "category"] as const satisfies readonly ColumnRole[];

/** Headers that name each role, best first, folded. */
const ROLE_PATTERNS: Record<ColumnRole, RegExp[]> = {
  name: [/^(nombre|name|titulo|title|denominacion)\b/, /^(producto|product|articulo|item|modelo|model)\b/, /\b(nombre|name|titulo|title)\b/],
  price: [/^(pvp|p\.v\.p)\b/, /^(precio|price|importe|tarifa)\b/, /\b(pvp|precio|price)\b/],
  category: [/^(categoria|category)\b/, /^(familia|family|seccion|section|departamento|department|grupo|group|coleccion|collection)\b/, /(categoria|category|familia)/],
};
/** A price column that is not the one a visitor pays (what the shop pays, a discount…). */
const NOT_A_SALE_PRICE = /\b(coste|costo|cost|compra|proveedor|mayorista|distribuidor|neto|descuento|discount|purchase|wholesale)\b/;
/** Columns worth listing besides the ones with a role. */
const ALSO_LISTED = [/^(marca|brand|fabricante|manufacturer)\b/, /^(stock|disponibilidad|availability|existencias)\b/];

/** The names a column goes by, folded: its label and its key (the header it came from). */
const named = (column: CatalogueColumn) => [foldText(column.label), foldText(column.key)];

/** A catalogue from before 1.0.6: it has columns and none says whether it is listed. */
export const needsRoles = (columns: readonly CatalogueColumn[]): boolean => columns.length > 0 && columns.every((column) => column.inList === undefined);

/**
 * Roles and listed columns proposed from the column names (CAT-D19), for a catalogue's first import and for one from
 * before 1.0.6. Only columns visible to the agent take part (CAT-D13). The name, price and category columns are listed,
 * and so are the brand and the stock when there are; without a name column, the first visible column is. The reference
 * column is always listed. Whatever role or list mark a column had is replaced.
 */
export function proposeRoles(columns: readonly CatalogueColumn[], refKey: string): CatalogueColumn[] {
  const candidates = columns.filter((column) => column.agentVisible && column.key !== refKey);
  const roles = new Map<string, ColumnRole>();
  for (const role of COLUMN_ROLES) {
    const allowed = (column: CatalogueColumn) => !roles.has(column.key) && (role !== "price" || !named(column).some((name) => NOT_A_SALE_PRICE.test(name)));
    for (const pattern of ROLE_PATTERNS[role]) {
      const found = candidates.find((column) => allowed(column) && named(column).some((name) => pattern.test(name)));
      if (found) {
        roles.set(found.key, role);
        break;
      }
    }
  }
  const listed = new Set(roles.keys());
  for (const pattern of ALSO_LISTED) {
    const found = candidates.find((column) => !listed.has(column.key) && named(column).some((name) => pattern.test(name)));
    if (found) listed.add(found.key);
  }
  if (![...roles.values()].includes("name")) {
    const first = candidates.find((column) => !roles.has(column.key));
    if (first) listed.add(first.key);
  }
  return columns.map(({ role: _role, inList: _inList, ...column }) => {
    const role = roles.get(column.key);
    return { ...column, inList: column.key === refKey || listed.has(column.key), ...(role ? { role } : {}) };
  });
}

/**
 * The columns as the agent reads them. A catalogue from before 1.0.6 lists the proposed columns while it waits for
 * the job that assigns its roles, but has no roles yet: its rows do not have a price or a category to filter by.
 */
export function effectiveColumns(columns: readonly CatalogueColumn[], refKey: string | null): CatalogueColumn[] {
  if (refKey === null || !needsRoles(columns)) return [...columns];
  return proposeRoles(columns, refKey).map(({ role: _role, ...column }) => column);
}

/** The key of the column with a role, if it is visible to the agent: a hidden column is never read for it (CAT-D13). */
export const roleKey = (columns: readonly CatalogueColumn[], role: ColumnRole): string | undefined =>
  columns.find((column) => column.role === role && column.agentVisible)?.key;

/** What `proposeRoles` chose, as the import preview shows it: the column with each role and the listed ones but the reference. */
export function proposedRolesOf(columns: readonly CatalogueColumn[], refKey: string): ProposedRoles {
  return {
    name: roleKey(columns, "name") ?? null,
    price: roleKey(columns, "price") ?? null,
    category: roleKey(columns, "category") ?? null,
    listed: columns.filter((column) => column.inList && column.agentVisible && column.key !== refKey).map((column) => column.key),
  };
}

/** Where a row's price and category come from. */
export interface DerivedKeys {
  price?: string;
  category?: string;
}

export const derivedKeysOf = (columns: readonly CatalogueColumn[]): DerivedKeys => ({ price: roleKey(columns, "price"), category: roleKey(columns, "category") });

/** The price of a row (as numeric text) and its category (folded), from the columns with those roles; null without. */
export function derivedOf(data: Readonly<Record<string, string>>, keys: DerivedKeys): { price: string | null; categoryNorm: string | null } {
  const value = (key: string | undefined) => (key !== undefined && Object.hasOwn(data, key) ? (data[key] ?? "") : "");
  const price = parsePrice(value(keys.price));
  const category = foldText(value(keys.category));
  return { price: price === null ? null : String(price), categoryNorm: category === "" ? null : category };
}