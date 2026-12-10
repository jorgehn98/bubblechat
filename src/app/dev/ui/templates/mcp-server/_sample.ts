// The MCP server the gallery shows: an invented inventory server of an invented brand. Descriptions and
// schemas are the server's own content, so they stay in English in both languages; dates and counts are
// preformatted per language, as the platform i18n will deliver them.
import type { McpConnection, McpListed, McpServerValues, McpToolRow } from "@/ui/templates/tools/McpServerTemplate";

import type { Lang } from "../../_copy";
import { copy } from "./_copy";

type ByLang = Record<Lang, string>;

export const serverUrl = "https://mcp.ciclosalameda.example/inventory";
export const host = "mcp.ciclosalameda.example";
export const prefix = "alameda";

export const limits = { maxActive: "20", timeoutMin: "1", timeoutMax: "20" };

/** A server that does not exist yet. */
export const newServer: McpServerValues = { prefix: "", url: "", headers: [], timeoutSeconds: "10", enabled: false };

/** A saved server: a secret header as the core reads it back (a name, never a value) and a plain one. */
export const savedServer: McpServerValues = {
  prefix,
  url: serverUrl,
  headers: [
    { name: "Authorization", secret: true },
    { name: "X-Source", secret: false, value: "bubblechat" },
  ],
  timeoutSeconds: "10",
  enabled: true,
};

const schema = (properties: Record<string, unknown>, required: string[] = []) => JSON.stringify({ type: "object", properties, required }, null, 2);

const reserveBefore = {
  description: "Reserve units of an item for a customer.",
  inputSchema: schema({ reference: { type: "string" }, quantity: { type: "integer", minimum: 1 } }, ["reference", "quantity"]),
};
const reserveAfter = {
  description: "Reserve units of an item for a customer and email them a confirmation with the pickup window.",
  inputSchema: schema(
    { reference: { type: "string" }, quantity: { type: "integer", minimum: 1 }, customer_email: { type: "string", format: "email" }, notes: { type: "string" } },
    ["reference", "quantity", "customer_email"],
  ),
};

/** Stand-in for the SHA-256 the core keeps of a tool's description and schema. */
export const reviewedFingerprint = "b7e1a94c0d2f58a3e6c1907d4b2fa8e5";

type Variant = "listed" | "changed";

/** Seven tools: two active, three off (one of them asks for personal data), one too large and one that clashes. */
export function tools(lang: Lang, variant: Variant = "listed"): McpToolRow[] {
  const reasons = copy[lang].reasons;
  const changed = variant === "changed";
  return [
    {
      remoteName: "search_items",
      exposedName: "alameda_search_items",
      description: "Search the stock of the Ciclos Alameda warehouse by reference or free text. Returns the reference, name and units in stock.",
      state: "active",
      inputSchema: schema({ query: { type: "string" }, limit: { type: "integer", minimum: 1 } }, ["query"]),
      fingerprint: "fp-search-items",
      personalData: false,
      recordFields: ["query"],
      properties: ["query", "limit"],
      exampleInput: JSON.stringify({ query: "example", limit: 1 }, null, 2),
    },
    {
      remoteName: "get_item",
      exposedName: "alameda_get_item",
      description: "Get one item of the warehouse by its reference, with its location and the date of the last count.",
      state: "active",
      inputSchema: schema({ reference: { type: "string" } }, ["reference"]),
      fingerprint: "fp-get-item",
      personalData: false,
      recordFields: [],
      properties: ["reference"],
      exampleInput: JSON.stringify({ reference: "example" }, null, 2),
    },
    changed
      ? {
          remoteName: "reserve_item",
          exposedName: "alameda_reserve_item",
          description: reserveAfter.description,
          state: "changed",
          inputSchema: reserveAfter.inputSchema,
          // The fingerprint of the AFTER version, as the core computes it: every form of the row posts it back.
          fingerprint: reviewedFingerprint,
          personalData: true,
          recordFields: ["reference"],
          properties: ["reference", "quantity", "customer_email", "notes"],
          exampleInput: JSON.stringify({ reference: "example", quantity: 1, customer_email: "user@example.com", notes: "example" }, null, 2),
          change: { before: reserveBefore, after: reserveAfter },
        }
      : {
          remoteName: "reserve_item",
          exposedName: "alameda_reserve_item",
          description: reserveBefore.description,
          state: "off",
          inputSchema: reserveBefore.inputSchema,
          fingerprint: "fp-reserve-item",
          personalData: true,
          recordFields: [],
          properties: ["reference", "quantity"],
          exampleInput: JSON.stringify({ reference: "example", quantity: 1 }, null, 2),
        },
    {
      remoteName: "list_warehouses",
      exposedName: "alameda_list_warehouses",
      description: "List the warehouses with their opening hours.",
      state: "off",
      inputSchema: schema({}),
      fingerprint: "fp-list-warehouses",
      personalData: false,
      recordFields: [],
      properties: [],
      exampleInput: "{}",
    },
    {
      remoteName: "price_history",
      exposedName: "alameda_price_history",
      description: "The prices an item has had in the last twelve months, one per month.",
      state: "off",
      inputSchema: schema({ reference: { type: "string" } }, ["reference"]),
      fingerprint: "fp-price-history",
      personalData: false,
      recordFields: [],
      properties: ["reference"],
      exampleInput: JSON.stringify({ reference: "example" }, null, 2),
    },
    {
      remoteName: "export_catalogue",
      exposedName: "alameda_export_catalogue",
      description: "Export the whole catalogue with every attribute of every item. The input schema describes each attribute of each family.",
      state: "unsupported",
      reason: { code: "schema_too_large", text: reasons.schema_too_large },
      inputSchema: schema({}),
      fingerprint: "fp-export-catalogue",
      personalData: false,
      recordFields: [],
      properties: [],
      exampleInput: "{}",
    },
    {
      remoteName: "Search-Items",
      exposedName: "alameda_search_items",
      description: "Search the items of the outlet by text. Its name normalises to the same one as search_items.",
      state: "unsupported",
      reason: { code: "name_conflict", text: reasons.name_conflict },
      inputSchema: schema({}),
      fingerprint: "fp-search-items-clash",
      personalData: false,
      recordFields: [],
      properties: [],
      exampleInput: "{}",
    },
  ];
}

const refreshed: ByLang = { es: "9 dic 2026, 10:42", en: "Dec 9, 2026, 10:42" };
const failedAt: ByLang = { es: "9 dic 2026, 11:15", en: "Dec 9, 2026, 11:15" };
const downSince: ByLang = { es: "11:20", en: "11:20 AM" };
const summary: ByLang = { es: "7 herramientas, 2 activas", en: "7 tools, 2 active" };

/** Listed with the newest protocol, or with the old one that goes through `initialize`. */
function listed(lang: Lang, legacy = false): McpListed {
  return legacy
    ? { protocol: "2025-06-18", server: "Almacén Faro 1.9.0", refreshedAt: refreshed[lang], summary: summary[lang] }
    : { protocol: "2026-07-28", server: "Inventario Alameda 2.4.1", refreshedAt: refreshed[lang], summary: summary[lang] };
}

export function connection(lang: Lang, kind: "never" | "connected" | "legacy" | "failed" | "down"): McpConnection {
  const c = copy[lang].connection;
  switch (kind) {
    case "never":
      return { status: "never" };
    case "connected":
      return { status: "connected", listed: listed(lang) };
    case "legacy":
      return { status: "connected", listed: listed(lang, true) };
    case "failed":
      return { status: "failed", listed: listed(lang), error: { code: "http_401", text: c.unauthorized, at: failedAt[lang] } };
    case "down":
      return { status: "down", listed: listed(lang), downSince: downSince[lang] };
  }
}

export const preview = JSON.stringify({ results: [{ reference: "CA-2041", name: "Casco urbano Brisa", stock: 14 }] }, null, 2);
