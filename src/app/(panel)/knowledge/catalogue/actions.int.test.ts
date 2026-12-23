import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { getCatalogue, getRow, listRows } from "@/cores/catalogue";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { deleteRowAction, saveColumnsAction, saveRowAction, setAgentAction } from "./actions";
import { importCsv, seedBot } from "./_seed.int";

// Needs the real catalogue core: the actions only need who is asking, the locale and a way to leave the page.
let current: Scope;
vi.mock("../../_auth/access", () => ({
  requireScope: async () => ({ scope: current }),
  requireAdmin: async () => {
    if (current.kind !== "admin") throw new Error("not-found");
    return { scope: current };
  },
}));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = admin;
});

const form = (entries: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
/** The page's own return path, bound to every action. */
const back = (botId: string) => `/knowledge/catalogue?bot=${botId}`;
const redirectOf = async (run: Promise<unknown>): Promise<string> => {
  const error = await run.catch((e: Error) => e);
  if (!(error instanceof Error)) throw new Error("expected a redirect");
  return error.message.replace("redirect:", "");
};

async function seed() {
  const { botId, clientId } = await seedBot(admin);
  await importCsv(admin, botId, "referencia,nombre,precio\nA-1,Uno,10\nB-2,Dos,20\n");
  const rows = await listRows(admin, { botId, limit: 10 });
  return { botId, clientId, rows: rows.items };
}

/** What the row editor posts for A-1, with the hash it was opened with. */
const typed = (contentHash: string | undefined, nombre: string, precio: string) =>
  form([...(contentHash === undefined ? [] : [["contentHash", contentHash] as [string, string]]), ["col.referencia", "A-1"], ["col.nombre", nombre], ["col.precio", precio]]);

/** A-1 open in the editor. */
async function openRow() {
  const { botId, rows } = await seed();
  const { id } = rows.find((r) => r.ref === "A-1")!;
  const read = async () => (await getRow(admin, id))!;
  const save = (data: FormData) => saveRowAction(botId, id, back(botId), {}, data);
  return { botId, read, save, loaded: (await read()).contentHash };
}

describe("saveRowAction", () => {
  it("creates a row from the editor's fields and goes back to the table with the notice", async () => {
    const { botId } = await seed();
    const to = await redirectOf(saveRowAction(botId, undefined, back(botId), {}, form([["col.referencia", "C-3"], ["col.nombre", "Tres"], ["col.precio", "30"]])));
    expect(to).toBe(`${back(botId)}&done=row_saved`);
    expect((await listRows(admin, { botId, limit: 10 })).items.map((r) => r.ref).toSorted()).toEqual(["A-1", "B-2", "C-3"]);
  });

  it("replaces the row it was bound to, whatever row id the form posts", async () => {
    const { botId, rows } = await seed();
    const a1 = rows.find((r) => r.ref === "A-1")!;
    const b2 = rows.find((r) => r.ref === "B-2")!;
    await redirectOf(saveRowAction(botId, a1.id, back(botId), {}, form([["rowId", b2.id], ["col.referencia", "A-1"], ["col.nombre", "Uno bis"], ["col.precio", "11"]])));
    const after = (await listRows(admin, { botId, limit: 10 })).items;
    expect(after.find((r) => r.id === a1.id)?.values.nombre).toBe("Uno bis");
    expect(after.find((r) => r.id === b2.id)?.values.nombre).toBe("Dos");
  });

  describe("over a row that changed after it was opened", () => {
    it("saves nothing, keeps what was typed and says why, also when trying again", async () => {
      const { botId, read, save, loaded } = await openRow();
      await importCsv(admin, botId, "referencia,precio\nA-1,15\n");
      const refused = {
        values: { referencia: "A-1", nombre: "Uno bis", precio: "10" },
        errors: {},
        formError: "This row changed after you opened it, so nothing was saved. Copy what you want to keep, reload the page and make your changes again.",
      };
      expect(await save(typed(loaded, "Uno bis", "10"))).toEqual(refused);
      expect(await save(typed(loaded, "Uno bis", "10"))).toEqual(refused);
      expect((await read()).values).toEqual({ referencia: "A-1", nombre: "Uno", precio: "15" });
    });

    it("says the row changed, and not that a field is wrong, when the change took a column away", async () => {
      const { botId, save, loaded } = await openRow();
      await redirectOf(saveColumnsAction(botId, back(botId), {}, form(columns({}, [["remove", "precio"], ["confirmRemove", "on"]]))));
      expect(await save(typed(loaded, "Uno bis", "10"))).toMatchObject({ errors: {}, formError: expect.stringContaining("This row changed") });
    });

    it("saves twice in a row, repeats a save whose answer was lost, and is not stopped by a change of another row", async () => {
      const { botId, read, save, loaded } = await openRow();
      await importCsv(admin, botId, "referencia,precio\nB-2,25\n");
      const done = `${back(botId)}&done=row_saved`;
      expect(await redirectOf(save(typed(loaded, "Uno bis", "10")))).toBe(done);
      expect(await redirectOf(save(typed(loaded, "Uno bis", "10")))).toBe(done);
      expect(await redirectOf(save(typed((await read()).contentHash, "Uno ter", "10")))).toBe(done);
      expect((await read()).values.nombre).toBe("Uno ter");
    });

    it("saves a form that does not say what it was opened with", async () => {
      const { botId, read, save } = await openRow();
      await importCsv(admin, botId, "referencia,precio\nA-1,15\n");
      await redirectOf(save(typed(undefined, "Uno bis", "10")));
      expect((await read()).values).toEqual({ referencia: "A-1", nombre: "Uno bis", precio: "10" });
    });
  });

  it("hands back what was typed and says the reference is taken, under its own field", async () => {
    const { botId } = await seed();
    const posted = form([["col.referencia", "a-1"], ["col.nombre", "Otra"], ["col.precio", "5"]]);
    const state = await saveRowAction(botId, undefined, back(botId), {}, posted);
    expect(state.values).toEqual({ referencia: "a-1", nombre: "Otra", precio: "5" });
    expect(state.errors).toEqual({ referencia: "Another row already has this reference. Open it from the table to change it." });
    expect(state.formError).toBe("Not saved: check the fields marked in red.");
  });

  it("says a bot of another client does not exist, and writes nothing", async () => {
    const { botId } = await seed();
    const other = await seedBot(admin);
    current = { kind: "client", userId: randomUUID(), clientId: other.clientId };
    const state = await saveRowAction(botId, undefined, back(botId), {}, form([["col.referencia", "Z-9"]]));
    expect(state.formError).toBe("It no longer exists or you do not have access to it.");
    expect((await listRows(admin, { botId, limit: 10 })).items.map((r) => r.ref)).not.toContain("Z-9");
  });

  it("never follows a return path that leaves the panel", async () => {
    const { botId } = await seed();
    const to = await redirectOf(saveRowAction(botId, undefined, "//evil.example/x", {}, form([["col.referencia", "D-4"]])));
    expect(to).toBe("/knowledge/catalogue?done=row_saved");
  });
});

describe("deleteRowAction", () => {
  it("deletes the row and goes back to the table", async () => {
    const { botId, rows } = await seed();
    const to = await redirectOf(deleteRowAction(botId, rows[0]!.id, back(botId), new FormData()));
    expect(to).toBe(`${back(botId)}&done=row_deleted`);
    expect((await listRows(admin, { botId, limit: 10 })).total).toBe(1);
  });

  it("does not delete a row of another bot: it goes back with the not-found notice", async () => {
    const { botId } = await seed();
    const other = await seed();
    const to = await redirectOf(deleteRowAction(botId, other.rows[0]!.id, back(botId), new FormData()));
    expect(to).toBe(`${back(botId)}&problem=not_found`);
    expect((await listRows(admin, { botId: other.botId, limit: 10 })).total).toBe(2);
  });
});

/** What the columns dialog posts for the seeded catalogue: only `nombre` visible and searchable. */
const columns = (labels: Record<string, string> = {}, extra: Array<[string, string]> = []): Array<[string, string]> => [
  ["key", "referencia"], ["label.referencia", labels.referencia ?? "Referencia"],
  ["key", "nombre"], ["label.nombre", labels.nombre ?? "Nombre"],
  ["key", "precio"], ["label.precio", labels.precio ?? "Precio"],
  ["agentVisible", "nombre"], ["searchable", "nombre"],
  ...extra,
];
const removingPrice = () => form(columns({ nombre: "Nombre nuevo" }, [["remove", "precio"]]));

describe("saveColumnsAction", () => {
  it("saves the labels and flags, and goes back with the notice", async () => {
    const { botId } = await seed();
    const to = await redirectOf(saveColumnsAction(botId, back(botId), {}, form(columns({ precio: "Precio sin IVA" }))));
    expect(to).toBe(`${back(botId)}&done=columns_saved`);
    const saved = await getCatalogue(admin, botId);
    expect(saved?.columns.find((c) => c.key === "precio")).toMatchObject({ label: "Precio sin IVA", agentVisible: false, searchable: false });
    expect(saved?.columns.find((c) => c.key === "referencia")).toMatchObject({ agentVisible: true, searchable: true });
  });

  it("refuses to remove a column without the confirmation, keeps what was submitted and reopens the dialog each time", async () => {
    const { botId } = await seed();
    const first = await saveColumnsAction(botId, back(botId), {}, removingPrice());
    expect(first.formError).toBe("Tick the box to confirm that the values of the removed columns are deleted.");
    expect(first.columns?.find((c) => c.key === "nombre")?.label).toBe("Nombre nuevo");
    expect(first.openKey).toBe(1);
    expect((await saveColumnsAction(botId, back(botId), first, removingPrice())).openKey).toBe(2);
    expect((await getCatalogue(admin, botId))?.columns.map((c) => c.key)).toContain("precio");
  });

  it("refuses a column chosen for two roles, under that column, and saves nothing", async () => {
    const { botId } = await seed();
    const twice = await saveColumnsAction(botId, back(botId), {}, form(columns({}, [["role.name", "nombre"], ["role.price", "nombre"]])));
    expect(twice.errors).toEqual({ nombre: "This column is chosen for two roles: choose another one in one of them." });
    // The selectors show the conflict back: `columns` holds one role per column and cannot.
    expect(twice.roles).toEqual({ name: "nombre", price: "nombre", category: "" });
    expect(twice.openKey).toBe(1);
    expect((await getCatalogue(admin, botId))?.columns.find((c) => c.key === "nombre")?.role).toBe("name");
  });

  it("shows an empty label under its column and refuses to remove the reference", async () => {
    const { botId } = await seed();
    const empty = await saveColumnsAction(botId, back(botId), {}, form(columns({ nombre: "" })));
    expect(empty.errors).toEqual({ nombre: "Fill in this field." });
    const reference = await saveColumnsAction(botId, back(botId), {}, form(columns({}, [["remove", "referencia"], ["confirmRemove", "on"]])));
    expect(reference.formError).toBe("The reference column cannot be removed.");
  });
});

describe("setAgentAction", () => {
  it("lets the admin switch the catalogue off and on", async () => {
    const { botId } = await seed();
    expect(await redirectOf(setAgentAction(botId, back(botId), form([])))).toBe(`${back(botId)}&done=agent_off`);
    expect((await getCatalogue(admin, botId))?.agentEnabled).toBe(false);
    expect(await redirectOf(setAgentAction(botId, back(botId), form([["agentEnabled", "on"]])))).toBe(`${back(botId)}&done=agent_on`);
    expect((await getCatalogue(admin, botId))?.agentEnabled).toBe(true);
  });

  it("answers a client user like a page that does not exist, and changes nothing", async () => {
    const { botId, clientId } = await seed();
    current = { kind: "client", userId: randomUUID(), clientId };
    await expect(setAgentAction(botId, back(botId), form([]))).rejects.toThrow("not-found");
    expect((await getCatalogue(admin, botId))?.agentEnabled).toBe(true);
  });
});
