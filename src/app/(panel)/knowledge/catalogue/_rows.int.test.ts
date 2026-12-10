import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { listRows } from "@/cores/catalogue";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { importCsv, seedBot } from "./_seed.int";
import { loadRows } from "./_rows";

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const refs = (loaded: Awaited<ReturnType<typeof loadRows>>) => loaded.page.items.map((row) => row.ref);

describe("loadRows", () => {
  it("returns the matches of a search, and the closest rows only when it matches nothing", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia,nombre\nCAND-07-U90,Candado reforzado exterior\nCAND-08-U60,Candado reforzado interior\nCAJA-01,Caja\n");

    const exact = await loadRows(admin, botId, "CAND-07", undefined);
    expect(refs(exact)).toEqual(["CAND-07-U90"]);
    expect(exact.similar).toBe(false);

    for (const typo of ["CAND-07-U90x", "CADN-07-U90", "candado reforzado exteriro"]) {
      const loaded = await loadRows(admin, botId, typo, undefined);
      expect(loaded.similar).toBe(true);
      expect(refs(loaded)[0]).toBe("CAND-07-U90");
      expect(loaded.page.nextCursor).toBeNull();
    }

    const nothing = await loadRows(admin, botId, "zzzzzzzz", undefined);
    expect(nothing).toMatchObject({ similar: false, page: { items: [], total: 0 } });
    // No search, no suggestion.
    expect((await loadRows(admin, botId, undefined, undefined)).similar).toBe(false);
  });

  it("does not suggest on a later page, and restarts from the first page on a cursor that does not decode", async () => {
    const { botId } = await seedBot(admin);
    await importCsv(admin, botId, "referencia\nA-1\nA-2\n");
    const broken = await loadRows(admin, botId, "A-", "invalid-cursor");
    expect(broken.cursor).toBeUndefined();
    expect(refs(broken)).toEqual(["A-1", "A-2"]);
    // A real cursor past the last row finds no rows, and no "similar" fallback replaces them.
    const first = await listRows(admin, { botId, search: "A-", limit: 1 });
    const later = await loadRows(admin, botId, "A-", first.nextCursor ?? undefined);
    expect(later.similar).toBe(false);
  });
});
