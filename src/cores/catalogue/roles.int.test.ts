import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { toCsv } from "@/platform/csv";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { InvalidInputError, type Scope } from "@/platform/domain";

import { agentStatus, applyImport, assignRoles, getByRefs, getCatalogue, previewImport, search, updateColumns, upsertRow } from ".";
import { lockBot, lockWait } from "./internal/store";

// Roles of the columns (CAT-D19): what the first import proposes, the price and category read from them, and the
// search's filters, order, pages and facets that they make possible; the record of several references at once; and the
// catalogues from before 1.0.6, which get their roles from a job or from their next import.

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const HEADERS = ["Referencia", "Nombre", "Categoría", "PVP", "Precio de coste", "Descripción"];
const ROWS = [
  ["L-1", "Lámpara de pie Arco", "Iluminación / Pie", "49,90 €", "20,00 €", "Para el salón"],
  ["L-2", "Lámpara de pie Duna", "Iluminación / Pie", "129.00", "60", "Para el dormitorio"],
  ["L-3", "Lámpara de mesa Sena", "Iluminación / Mesa", "1.234,50 € IVA incl.", "700", "De diseño"],
  ["L-4", "Lámpara de mesa Vega", "Iluminación / Mesa", "Consultar", "", "Bajo pedido"],
  ["R-1", "Regleta seis tomas", "Electricidad / Regletas", "€9.95", "3", "Con interruptor"],
  ["R-2", "Regleta cuatro tomas", "Electricidad / Regletas", "12,5", "4", "Sin interruptor"],
];

async function importRows(botId: string, rows: string[][]) {
  const preview = await previewImport(admin, { botId, file: { name: "c.csv", bytes: new TextEncoder().encode(toCsv(HEADERS, rows, { delimiter: ";" })) } });
  await applyImport(admin, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
}

async function shop(rows = ROWS) {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Shop", systemPrompt: "x", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;
  await importRows(botId, rows);
  return botId;
}

const refs = (result: { rows: Array<{ ref: string }> }) => result.rows.map((row) => row.ref);

describe("catalogue: roles proposed at the first import", () => {
  it("takes the name, the sale price and the category from the headers, and lists them", async () => {
    const botId = await shop();
    const columns = (await getCatalogue(admin, botId))!.columns;
    expect(columns.map(({ key, inList, role }) => [key, inList, role])).toEqual([
      ["Referencia", true, undefined],
      ["Nombre", true, "name"],
      ["Categoría", true, "category"],
      ["PVP", true, "price"],
      ["Precio de coste", false, undefined],
      ["Descripción", false, undefined],
    ]);
    expect((await agentStatus(botId))?.columns.filter((column) => column.role).map((column) => [column.label, column.role])).toEqual([
      ["Nombre", "name"],
      ["Categoría", "category"],
      ["PVP", "price"],
    ]);
    // A search lists the reference and the listed columns only.
    expect((await search(botId, "regleta seis")).rows[0]).toEqual({ ref: "R-1", values: { Nombre: "Regleta seis tomas", Categoría: "Electricidad / Regletas", PVP: "€9.95" } });
  });
});

const upload = (rows: string[][]) => ({ name: "c.csv", bytes: new TextEncoder().encode(toCsv(HEADERS, rows, { delimiter: ";" })) });

describe("catalogue: the roles in the import preview", () => {
  it("shows what the first import proposes, and nothing on the next one, which leaves the roles alone", async () => {
    const botId = await shop();
    const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
    const fresh = (await createBot(admin, { clientId, name: "Empty", systemPrompt: "x", model: "openai/gpt-5.5", fallbackModels: [], zdr: false })).id;
    expect((await previewImport(admin, { botId: fresh, file: upload(ROWS) })).proposedRoles).toEqual({
      name: "Nombre",
      price: "PVP",
      category: "Categoría",
      listed: ["Nombre", "Categoría", "PVP"],
    });
    expect((await previewImport(admin, { botId, file: upload(ROWS) })).proposedRoles).toBeNull();
  });

  it("shows them on the next import of a catalogue from before 1.0.6", async () => {
    const botId = await shop();
    await asBefore(botId);
    expect((await previewImport(admin, { botId, file: upload(ROWS) })).proposedRoles).toMatchObject({ price: "PVP" });
  });
});

describe("catalogue: filters, order and facets of a search", () => {
  it("keeps the rows within a price range, leaves out the ones without a price and orders by price", async () => {
    const botId = await shop();
    expect(refs(await search(botId, "lámpara", { maxPrice: 130 })).toSorted()).toEqual(["L-1", "L-2"]);
    expect(refs(await search(botId, "lámpara", { maxPrice: 130, sort: "price_desc" }))).toEqual(["L-2", "L-1"]);
    // Without a price, a row goes last in a price order.
    expect(refs(await search(botId, "lámpara", { sort: "price_asc" }))).toEqual(["L-1", "L-2", "L-3", "L-4"]);
    expect(refs(await search(botId, "", { minPrice: 10, sort: "price_asc" }))).toEqual(["R-2", "L-1", "L-2", "L-3"]);
  });

  it("orders by price only the rows that match best when no row has every word", async () => {
    // «Bombilla para lámpara» holds only «lámpara», which 5 rows share; «pie» is in 2 and «azul» in none.
    const botId = await shop([...ROWS, ["B-1", "Bombilla para lámpara", "Iluminación / Bombillas", "2 €", "", ""]]);
    const cheapest = refs(await search(botId, "lámpara pie azul", { sort: "price_asc" }));
    expect(cheapest.slice(0, 2)).toEqual(["L-1", "L-2"]);
    // By relevance the same rows lead, and the weaker ones still follow.
    expect(refs(await search(botId, "lámpara pie azul")).slice(0, 2).toSorted()).toEqual(["L-1", "L-2"]);
    expect(refs(await search(botId, "lámpara pie azul"))).toContain("B-1");
  });

  it("filters by a part of the category, folded, and lists by filters alone with an exact total", async () => {
    const botId = await shop();
    const listed = await search(botId, "", { category: "MESA" });
    expect(listed).toMatchObject({ total: 2, hasMore: false });
    expect(refs(listed).toSorted()).toEqual(["L-3", "L-4"]);
    expect(refs(await search(botId, "tomas", { category: "electricidad", maxPrice: 10 }))).toEqual(["R-1"]);
    expect(await search(botId, "lámpara", { category: "regletas" })).toEqual({ total: 0, hasMore: false, rows: [] });
  });

  it("gives the categories and the price range of all the matches", async () => {
    const botId = await shop();
    expect((await search(botId, "lámpara")).facets).toEqual({
      categories: [
        { value: "Iluminación / Mesa", rows: 2 },
        { value: "Iluminación / Pie", rows: 2 },
      ],
      price: { min: 49.9, max: 1234.5 },
    });
    expect((await search(botId, "lámpara mesa", { maxPrice: 1 })).facets).toBeUndefined();
  });

  it("lists every category of a listing, and says when the facets leave categories out", async () => {
    // 12 categories of 2 rows each, all of them cups.
    const twelve = Array.from({ length: 24 }, (_, i) => [`T-${i}`, `Taza ${i}`, `Menaje ${String(i % 12).padStart(2, "0")}`, "5", "", ""]);
    const botId = await shop(twelve);
    const listing = await search(botId, "");
    expect(listing.facets?.categories).toHaveLength(12);
    expect(listing.facetsTruncated).toBeUndefined();
    // A search with words gives the 10 commonest of what it found, and says there are more.
    const cups = await search(botId, "taza");
    expect(cups.facets?.categories).toHaveLength(10);
    expect(cups.facetsTruncated).toBe(true);
    // A listing has up to 200: past them, it says so too.
    const many = await shop(Array.from({ length: 201 }, (_, i) => [`C-${i}`, `Taza ${i}`, `Familia ${i}`, "5", "", ""]));
    const all = await search(many, "", { limit: 1 });
    expect(all.facets?.categories).toHaveLength(200);
    expect(all.facetsTruncated).toBe(true);
  });
});

describe("catalogue: pages of a search", () => {
  it("pages a listing with an exact total, each row once", async () => {
    const botId = await shop();
    const first = await search(botId, "", { limit: 4 });
    expect(first).toMatchObject({ total: 6, hasMore: true });
    const second = await search(botId, "", { limit: 4, offset: 4 });
    expect(second).toMatchObject({ total: 6, hasMore: false });
    expect([...refs(first), ...refs(second)].toSorted()).toEqual(["L-1", "L-2", "L-3", "L-4", "R-1", "R-2"]);
  });

  it("orders rows that tie by an order that says nothing, not by reference, in a text tier and in a listing", async () => {
    // 40 candles that match alike, 20 of each brand: by reference the first page was all of one brand («BN-…»).
    const candles = Array.from({ length: 40 }, (_, i) => [`${i < 20 ? "BN" : "CS"}-${String(i).padStart(2, "0")}`, "Vela aromática", "Velas", "5", "", ""]);
    const botId = await shop(candles);
    const brands = (result: { rows: Array<{ ref: string }> }) => new Set(refs(result).map((ref) => ref.slice(0, 2)));
    expect(brands(await search(botId, "vela aromática"))).toEqual(new Set(["BN", "CS"]));
    expect(brands(await search(botId, "vela perfumada"))).toEqual(new Set(["BN", "CS"]));
    expect(brands(await search(botId, ""))).toEqual(new Set(["BN", "CS"]));
    // The order is stable: the next page goes on where the first one ended.
    const pages = [...refs(await search(botId, "vela aromática")), ...refs(await search(botId, "vela aromática", { offset: 20 }))];
    expect(new Set(pages).size).toBe(40);
  });

  it("reads past the candidates of a tier page by page, saying while it does that the total is a minimum", async () => {
    const many = Array.from({ length: 130 }, (_, i) => [`T-${String(i).padStart(3, "0")}`, `Taza ${i}`, "Menaje", "5", "", ""]);
    const botId = await shop(many);
    const first = await search(botId, "taza");
    expect(first).toMatchObject({ total: 100, totalIsMinimum: true, hasMore: true });
    expect(first.rows).toHaveLength(20);
    // The facets say what the candidates hold; a price range of a capped tier would claim bounds of rows not read.
    expect(first.facets).toEqual({ categories: [{ value: "Menaje", rows: 100 }] });
    const later = await search(botId, "taza", { offset: 100, limit: 20 });
    expect(later).toMatchObject({ total: 121, totalIsMinimum: true, hasMore: true });
    const last = await search(botId, "taza", { offset: 120, limit: 20 });
    expect(last.rows).toHaveLength(10);
    expect(last).toMatchObject({ total: 130, hasMore: false });
    expect(last.totalIsMinimum).toBeUndefined();
    const all = new Set([...refs(first), ...refs(later), ...refs(last)]);
    expect(all.size).toBe(50);
  });
});

/** Saves the columns as they are, with what `change` gives each one on top. */
async function edit(botId: string, change: (column: { key: string; agentVisible: boolean }) => object) {
  const columns = (await getCatalogue(admin, botId))!.columns;
  await updateColumns(admin, { botId, columns: columns.map((column) => ({ ...column, ...change(column) })), remove: [], confirmRemove: false });
}

/** What a catalogue written by 1.0.5 looks like: columns without roles nor list marks, rows without price or category. */
async function asBefore(botId: string) {
  const db = getDb();
  await db.execute(sql`update cat_catalogues set columns = (select jsonb_agg(c - 'inList' - 'role') from jsonb_array_elements(columns) as c) where bot_id = ${botId}`);
  await db.execute(sql`update cat_rows set price = null, category_norm = null where bot_id = ${botId}`);
}

describe("catalogue: a total that later tiers may raise", () => {
  it("says the total is a minimum when the tiers before the last filled the page, and counts more on a later page", async () => {
    // 25 rows hold «regleta» and «tomas»; 5 more hold only «regleta».
    const both = Array.from({ length: 25 }, (_, i) => [`RB-${String(i).padStart(2, "0")}`, `Regleta tomas ${i}`, "Electricidad", "5", "", ""]);
    const one = Array.from({ length: 5 }, (_, i) => [`RO-${i}`, `Regleta ${i}`, "Electricidad", "5", "", ""]);
    const botId = await shop([...both, ...one]);
    const first = await search(botId, "regleta tomas");
    expect(first).toMatchObject({ total: 25, totalIsMinimum: true, hasMore: true });
    const second = await search(botId, "regleta tomas", { offset: 20 });
    expect(second.total).toBe(30);
    expect(second.totalIsMinimum).toBeUndefined();
    expect(refs(second).slice(-5).toSorted()).toEqual(["RO-0", "RO-1", "RO-2", "RO-3", "RO-4"]);
  });

  it("says another page follows when the first tiers fill the page exactly, and only when one does", async () => {
    const both = Array.from({ length: 20 }, (_, i) => [`RB-${String(i).padStart(2, "0")}`, `Regleta tomas ${i}`, "Electricidad", "5", "", ""]);
    const one = Array.from({ length: 5 }, (_, i) => [`RO-${i}`, `Regleta ${i}`, "Electricidad", "5", "", ""]);
    const botId = await shop([...both, ...one]);
    expect(await search(botId, "regleta tomas")).toMatchObject({ total: 25, hasMore: true });
    expect(refs(await search(botId, "regleta tomas", { offset: 20 })).toSorted()).toEqual(["RO-0", "RO-1", "RO-2", "RO-3", "RO-4"]);
    // Nothing else matches: a full page is then the last one, and its total exact.
    const last = await search(await shop(both), "regleta tomas");
    expect(last).toMatchObject({ total: 20, hasMore: false });
    expect(last.totalIsMinimum).toBeUndefined();
  });
});

describe("catalogue: two bots in the same tables", () => {
  it("never counts a word, a category or a price of another bot's catalogue", async () => {
    const mine = await shop();
    await shop([["Z-1", "Trampolín elástico", "Jardín / Ocio", "9.999 €", "", ""]]);
    expect(await search(mine, "trampolín")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["trampolin"] });
    // «elastikco» is close to «elastico», a word of the other bot only: not a typo of any word of mine.
    expect(await search(mine, "elastikco")).toEqual({ total: 0, hasMore: false, rows: [], missingWords: ["elastikco"] });
    const { facets } = await search(mine, "");
    expect(facets?.categories?.map((entry) => entry.value).toSorted()).toEqual(["Electricidad / Regletas", "Iluminación / Mesa", "Iluminación / Pie"]);
    expect(facets?.price).toEqual({ min: 9.95, max: 1234.5 });
  });
});

describe("catalogue: roles edited in the columns", () => {

  it("reads every row's price again from the column that gets the role", async () => {
    const botId = await shop();
    await edit(botId, (column) => (column.key === "PVP" ? { role: null } : column.key === "Precio de coste" ? { role: "price" } : {}));
    expect(refs(await search(botId, "", { maxPrice: 10, sort: "price_asc" }))).toEqual(["R-1", "R-2"]);
    expect((await agentStatus(botId))?.columns.find((column) => column.role === "price")?.label).toBe("Precio de coste");
  });

  it("refuses two columns with the same role", async () => {
    const botId = await shop();
    const columns = (await getCatalogue(admin, botId))!.columns;
    const update = { botId, columns: columns.map((column) => (column.key === "Precio de coste" ? { ...column, role: "price" as const } : column)), remove: [], confirmRemove: false };
    await expect(updateColumns(admin, update)).rejects.toEqual(new InvalidInputError({ "role.Precio de coste": "duplicate" }));
  });

  it("does not filter by a price column hidden from the agent, nor tell the agent it has one", async () => {
    const botId = await shop();
    await edit(botId, (column) => (column.key === "PVP" ? { agentVisible: false } : {}));
    expect((await agentStatus(botId))?.columns.some((column) => column.role === "price")).toBe(false);
    expect(await search(botId, "", { maxPrice: 1_000 })).toEqual({ total: 0, hasMore: false, rows: [] });
    expect(JSON.stringify(await search(botId, "regleta"))).not.toContain("9.95");
  });
});

describe("catalogue: the record of several references", () => {
  it("answers each reference, with only the columns asked for and the ones it does not know", async () => {
    const botId = await shop();
    const { items, unknownColumns } = await getByRefs(botId, ["L-1", " l-2 ", "L-9"], { columns: ["Nombre", "PVP", "Color"] });
    expect(items).toEqual([
      { reference: "L-1", found: true, row: { ref: "L-1", values: { Nombre: "Lámpara de pie Arco", PVP: "49,90 €" } } },
      { reference: " l-2 ", found: true, row: { ref: "L-2", values: { Nombre: "Lámpara de pie Duna", PVP: "129.00" } } },
      // Its letters and digits are too few to suggest others by similarity.
      { reference: "L-9", found: false, suggestions: [], containing: [] },
    ]);
    expect(unknownColumns).toEqual(["Color"]);
    // Several references not found get their suggestions from one statement, each its own.
    const near = await getByRefs(botId, ["L-1x9", "R-2x", "Q-77"]);
    expect(near.items.map((item) => (item.found ? "found" : item.suggestions))).toEqual([expect.arrayContaining(["L-1"]), expect.arrayContaining(["R-2"]), []]);
    expect((await getByRefs(botId, ["R-1"])).items[0]).toMatchObject({ found: true, row: { values: { Descripción: "Con interruptor", "Precio de coste": "3" } } });
  });

  it("suggests first the references that contain a bare number, and tells them from the merely similar ones", async () => {
    const botId = await shop([
      ["CS-4320", "Calefactor Luna plata", "Climatización", "70", "", ""],
      ["CS-4321", "Calefactor Luna dorado", "Climatización", "78", "", ""],
      // Too long to be similar to «4321» by trigrams, but it contains it.
      ["HOGAR-LAMPARA-0004321", "Lámpara", "Iluminación", "20", "", ""],
    ]);
    const [item] = (await getByRefs(botId, ["4321"])).items;
    expect(item).toMatchObject({ found: false });
    const { suggestions, containing } = item as { suggestions: string[]; containing: string[] };
    expect(containing.toSorted()).toEqual(["CS-4321", "HOGAR-LAMPARA-0004321"]);
    expect(suggestions.slice(0, 2).toSorted()).toEqual(["CS-4321", "HOGAR-LAMPARA-0004321"]);
    expect(containing).not.toContain("CS-4320");
  });
});

describe("catalogue: a catalogue from before 1.0.6", () => {
  it("lists the proposed columns at once, filters only once the job gave it roles, and the job does it once", async () => {
    const botId = await shop();
    await asBefore(botId);
    // A catalogue whose columns cannot be read does not stop the job.
    const broken = await shop();
    await getDb().execute(sql`update cat_catalogues set columns = '[null]'::jsonb where bot_id = ${broken}`);
    expect((await agentStatus(botId))?.columns.filter((column) => column.inList).map((column) => column.label)).toEqual(["Nombre", "Categoría", "PVP"]);
    expect((await agentStatus(botId))?.columns.some((column) => column.role)).toBe(false);
    expect(await search(botId, "", { maxPrice: 50 })).toMatchObject({ total: 0 });

    expect((await assignRoles()).assigned).toBeGreaterThanOrEqual(1);
    expect(refs(await search(botId, "", { maxPrice: 50, sort: "price_asc" }))).toEqual(["R-1", "R-2", "L-1"]);
    expect((await getCatalogue(admin, botId))!.columns.find((column) => column.key === "PVP")).toMatchObject({ inList: true, role: "price" });
    const version = (await getCatalogue(admin, botId))!.version;
    await assignRoles();
    expect((await getCatalogue(admin, botId))!.version).toBe(version);
  });

  it("shows the proposal in the columns dialog, and saving the dialog keeps it and gives every row its price", async () => {
    const botId = await shop();
    await asBefore(botId);
    const shown = (await getCatalogue(admin, botId))!.columns;
    expect(shown.find((column) => column.key === "PVP")).toMatchObject({ inList: true, role: "price" });
    // What the dialog posts: every column with its list mark and its role, none left out.
    await updateColumns(admin, { botId, columns: shown.map((column) => ({ ...column, inList: column.inList ?? false, role: column.role ?? null })), remove: [], confirmRemove: false });
    const stored = await getDb().execute<{ columns: Array<{ key: string; role?: string }> }>(sql`select columns from cat_catalogues where bot_id = ${botId}`);
    expect(stored[0]?.columns.find((column) => column.key === "PVP")?.role).toBe("price");
    expect(refs(await search(botId, "", { maxPrice: 50, sort: "price_asc" }))).toEqual(["R-1", "R-2", "L-1"]);
  });

  it("derives the rows again after an older release wrote them (a rollback, then 1.0.6 again), and not after its own writes", async () => {
    const botId = await shop();
    const db = getDb();
    const derivedIsCurrent = async () => (await db.execute<{ ok: boolean }>(sql`select derived_version = version as ok from cat_catalogues where bot_id = ${botId}`))[0]?.ok;
    expect(await derivedIsCurrent()).toBe(true);
    // 1.0.5 rewrites a row's data and raises the version, and knows nothing of its price.
    await db.execute(sql`update cat_rows set data = jsonb_set(data, '{PVP}', '"3 €"') where bot_id = ${botId} and ref = 'L-1'`);
    await db.execute(sql`update cat_catalogues set version = version + 1 where bot_id = ${botId}`);
    expect(refs(await search(botId, "", { maxPrice: 5 }))).toEqual([]);
    expect((await assignRoles()).derived).toBeGreaterThanOrEqual(1);
    expect(refs(await search(botId, "", { maxPrice: 5 }))).toEqual(["L-1"]);
    expect(await derivedIsCurrent()).toBe(true);
  });

  it("makes the words of a catalogue again after a release that does not know them wrote it", async () => {
    const botId = await shop();
    const db = getDb();
    // «Lampra» is close to «lámpara», a word of the catalogue, and no row contains it.
    expect(refs(await search(botId, "lampra")).toSorted()).toEqual(["L-1", "L-2", "L-3", "L-4"]);
    // 1.0.6 adds a row and raises the version: it knows nothing of cat_words, nor of words_version.
    await db.execute(sql`insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text)
      values (${botId}, 'P-1', 'p-1', 'p1', '{"Referencia": "P-1", "Nombre": "Plafón"}', 'x', 'p-1 plafon')`);
    await db.execute(sql`update cat_catalogues set version = version + 1, derived_version = version + 1 where bot_id = ${botId}`);
    // «Plafonn» is close to «plafon», which only the new row holds: not a word of the catalogue yet.
    expect(await search(botId, "plafonn")).toMatchObject({ total: 0, missingWords: ["plafonn"] });
    expect((await assignRoles()).derived).toBeGreaterThanOrEqual(1);
    expect(refs(await search(botId, "plafonn"))).toEqual(["P-1"]);
    const [versions] = await db.execute<{ ok: boolean }>(sql`select words_version = version and derived_version = version as ok from cat_catalogues where bot_id = ${botId}`);
    expect(versions?.ok).toBe(true);
  });

  it("reads every stored price again when an older release read it, an edit or its own mark of being current notwithstanding", async () => {
    const botId = await shop([
      ["D-1", "Taza", "Menaje", "34.000000", "", ""],
      ["D-2", "Plato", "Menaje", "12.9900", "", ""],
      ["D-3", "Olla", "Menaje", "1299.0000", "", ""],
    ]);
    const db = getDb();
    const cheap = async () => refs(await search(botId, "", { maxPrice: 50, sort: "price_asc" }));
    /** 1.1.0 stored these prices, and takes its rows for derived and their words for made. */
    const writtenBefore = async () => {
      await db.execute(sql`update cat_rows set price = case ref when 'D-1' then 34000 when 'D-2' then 12990 when 'D-3' then 1299 else 2500 end where bot_id = ${botId}`);
      await db.execute(sql`update cat_catalogues set version = version + 1, derived_version = version + 1, words_version = version + 1 where bot_id = ${botId}`);
    };
    await writtenBefore();
    expect(await cheap()).toEqual([]);
    // An edit before the job runs corrects its own row only: the others still wait for the job.
    await upsertRow(admin, { botId, values: { Referencia: "D-4", Nombre: "Vaso", PVP: "2.500000" } });
    expect(await cheap()).toEqual(["D-4"]);
    const version = (await getCatalogue(admin, botId))!.version;
    expect((await assignRoles()).derived).toBeGreaterThanOrEqual(1);
    expect(await cheap()).toEqual(["D-4", "D-2", "D-1"]);
    expect((await getCatalogue(admin, botId))!.version).toBe(version);
    expect(await assignRoles()).toEqual({ assigned: 0, derived: 0, words: 0 });
    // The same after going back to 1.1.0, which writes again, and forward.
    await writtenBefore();
    expect(await cheap()).toEqual([]);
    await assignRoles();
    expect(await cheap()).toEqual(["D-4", "D-2", "D-1"]);
  });

  it("does not read the words again for a change of columns that changes no row, nor take stale words for current", async () => {
    const botId = await shop();
    const db = getDb();
    const wordsCurrent = async () => (await db.execute<{ ok: boolean }>(sql`select words_version = version as ok from cat_catalogues where bot_id = ${botId}`))[0]?.ok;
    await edit(botId, (column) => (column.key === "Descripción" ? { label: "Texto" } : {}));
    expect(await wordsCurrent()).toBe(true);
    // Words left behind (a write of 1.0.6) stay behind after a rename, for the startup job.
    await db.execute(sql`update cat_catalogues set version = version + 1, derived_version = version + 1 where bot_id = ${botId}`);
    await edit(botId, (column) => (column.key === "Descripción" ? { label: "Notas" } : {}));
    expect(await wordsCurrent()).toBe(false);
    expect((await assignRoles()).derived).toBeGreaterThanOrEqual(1);
    expect(await wordsCurrent()).toBe(true);
  });

  it("leaves a bot busy with an import for the retry and goes on with the others", async () => {
    const [first, second] = [await shop(), await shop()].toSorted();
    await asBefore(first!);
    await asBefore(second!);
    const wait = lockWait.ms;
    lockWait.ms = 100;
    const held = Promise.withResolvers<void>();
    const isLocked = Promise.withResolvers<void>();
    const release = held.resolve;
    const locked = isLocked.resolve;
    const holder = getDb().transaction(async (tx) => {
      await lockBot(tx, first!);
      locked();
      await held.promise;
    });
    try {
      await isLocked.promise;
      await expect(assignRoles()).rejects.toThrow(/busy/);
      expect((await agentStatus(second!))?.columns.some((column) => column.role === "price")).toBe(true);
      expect((await agentStatus(first!))?.columns.some((column) => column.role === "price")).toBe(false);
    } finally {
      release();
      await holder;
      lockWait.ms = wait;
    }
    await assignRoles();
    expect((await agentStatus(first!))?.columns.some((column) => column.role === "price")).toBe(true);
  });

  it("gets its roles from its next import, and every row its price, the ones the file does not bring too", async () => {
    const botId = await shop();
    await asBefore(botId);
    await importRows(botId, [ROWS[4]!]);
    expect(refs(await search(botId, "", { maxPrice: 50, sort: "price_asc" }))).toEqual(["R-1", "R-2", "L-1"]);
  });
});