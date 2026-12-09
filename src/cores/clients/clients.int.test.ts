import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { auditFor } from "@/platform/audit";
import { closeDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { encodeCursor } from "@/platform/db/cursor";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  archiveClient,
  clientStatus,
  createClient,
  getClient,
  getClients,
  listClients,
  renameClient,
  restoreClient,
  type ListClientsInput,
} from ".";

const admin: Scope = { kind: "admin", userId: randomUUID() };

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

/** A name unique to this test, so files sharing the run's database never collide. */
const tag = () => randomUUID().slice(0, 8);

const actionsOf = async (id: string) =>
  (await auditFor({ type: "client", id }, { limit: 20 })).items.map((entry) => entry.change.action).toReversed();

async function allPages(input: Omit<ListClientsInput, "cursor">) {
  const names: string[] = [];
  let cursor: string | undefined;
  let total = -1;
  do {
    const page = await listClients(admin, { ...input, cursor });
    names.push(...page.items.map((client) => client.name));
    total = page.total;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return { names, total };
}

describe("clients", () => {
  it("creates, renames, archives and restores a client, recording each change once", async () => {
    const name = `Acme ${tag()}`;
    const { id } = await createClient(admin, { name: `  ${name} ` });
    expect(await getClient(admin, id)).toMatchObject({ id, name, status: "active", archivedAt: null });

    await renameClient(admin, id, { name: `${name} Ltd` });
    await renameClient(admin, id, { name: `${name} Ltd` });
    await archiveClient(admin, id);
    await archiveClient(admin, id);
    expect(await clientStatus(id)).toBe("archived");
    expect((await getClient(admin, id))?.archivedAt).toBeInstanceOf(Date);
    await restoreClient(admin, id);
    await restoreClient(admin, id);
    expect(await clientStatus(id)).toBe("active");

    expect(await actionsOf(id)).toEqual(["client.create", "client.rename", "client.archive", "client.restore"]);
    const [entry] = (await auditFor({ type: "client", id }, { limit: 1 })).items;
    expect(entry).toMatchObject({ actor: { type: "admin", id: admin.userId }, subject: { clientId: id } });
  });

  it("rejects a name another client has, whatever its case", async () => {
    const name = `Duplicate ${tag()}`;
    const { id } = await createClient(admin, { name });
    const other = await createClient(admin, { name: `Other ${tag()}` });
    await expect(createClient(admin, { name: name.toUpperCase() })).rejects.toThrow(new ConflictError("name_taken"));
    await expect(renameClient(admin, other.id, { name: name.toLowerCase() })).rejects.toThrow(new ConflictError("name_taken"));
    // A client may change the case of its own name.
    await renameClient(admin, id, { name: name.toUpperCase() });
    expect(await actionsOf(other.id)).toEqual(["client.create"]);
  });

  it("validates names", async () => {
    await expect(createClient(admin, { name: "   " })).rejects.toThrow(InvalidInputError);
    const error = await createClient(admin, { name: "x".repeat(121) }).catch((e: unknown) => e);
    expect((error as InvalidInputError).fields).toEqual({ name: "too_long" });
  });

  it("answers a malformed or unknown id as not found", async () => {
    for (const id of ["not-a-uuid", randomUUID()]) {
      await expect(renameClient(admin, id, { name: `X ${tag()}` })).rejects.toThrow(NotFoundError);
      await expect(archiveClient(admin, id)).rejects.toThrow(NotFoundError);
      await expect(restoreClient(admin, id)).rejects.toThrow(NotFoundError);
      expect(await getClient(admin, id)).toBeNull();
      expect(await clientStatus(id)).toBeNull();
    }
  });

  it("lists with a literal search, a status filter and a cursor, newest first", async () => {
    const run = tag();
    const names = [`${run} a%b`, `${run} a_b`, `${run} axb`, `${run} plain`];
    const ids = [];
    for (const name of names) ids.push((await createClient(admin, { name })).id);
    await archiveClient(admin, ids[3] as string);

    expect(await allPages({ search: run, limit: 1 })).toEqual({ names: names.toReversed(), total: 4 });
    expect(await allPages({ search: `${run} a%`, limit: 2 })).toEqual({ names: [`${run} a%b`], total: 1 });
    expect(await allPages({ search: `${run} a_`, limit: 2 })).toEqual({ names: [`${run} a_b`], total: 1 });
    expect(await allPages({ search: run, status: "active", limit: 2 })).toEqual({ names: names.slice(0, 3).toReversed(), total: 3 });
    expect(await allPages({ search: run, status: "archived", limit: 2 })).toEqual({ names: [`${run} plain`], total: 1 });
  });

  it("rejects a well-formed cursor whose id is not a uuid instead of failing in Postgres", async () => {
    const cursor = encodeCursor({ at: "2026-12-08T10:15:30.123456Z", id: "abc" });
    await expect(listClients(admin, { cursor, limit: 10 })).rejects.toThrow(InvalidCursorError);
  });

  it("refuses commands and the list to a client scope, which sees only its own client", async () => {
    const own = await createClient(admin, { name: `Own ${tag()}` });
    const other = await createClient(admin, { name: `Other ${tag()}` });
    const client: Scope = { kind: "client", userId: randomUUID(), clientId: own.id };

    await expect(createClient(client, { name: `Mine ${tag()}` })).rejects.toThrow(ForbiddenError);
    await expect(renameClient(client, own.id, { name: `Mine ${tag()}` })).rejects.toThrow(ForbiddenError);
    await expect(archiveClient(client, own.id)).rejects.toThrow(ForbiddenError);
    await expect(restoreClient(client, own.id)).rejects.toThrow(ForbiddenError);
    await expect(listClients(client, { limit: 10 })).rejects.toThrow(ForbiddenError);

    expect(await getClient(client, own.id)).toMatchObject({ id: own.id });
    expect(await getClient(client, other.id)).toBeNull();
  });
});
describe("getClients", () => {
  it("gives the clients named, the same as getClient, leaving out unknown and malformed ids", async () => {
    const a = (await createClient(admin, { name: `A ${tag()}` })).id;
    const b = (await createClient(admin, { name: `B ${tag()}` })).id;
    await archiveClient(admin, b);

    const found = await getClients(admin, { ids: [a, b, randomUUID(), "not-a-uuid"] });
    expect(Object.keys(found).toSorted()).toEqual([a, b].toSorted());
    expect(found[a]).toEqual(await getClient(admin, a));
    expect(found[b]).toEqual(await getClient(admin, b));
    expect(found[b]).toMatchObject({ status: "archived" });
  });

  it("gives a client user only its own client, whatever ids it names", async () => {
    const own = (await createClient(admin, { name: `Own ${tag()}` })).id;
    const other = (await createClient(admin, { name: `Other ${tag()}` })).id;
    const client: Scope = { kind: "client", userId: randomUUID(), clientId: own };
    expect(Object.keys(await getClients(client, { ids: [own, other] }))).toEqual([own]);
    expect(await getClients(client, { ids: [other] })).toEqual({});
  });

  it("answers nothing for no ids, and refuses more ids than a page holds", async () => {
    expect(await getClients(admin, { ids: [] })).toEqual({});
    await expect(getClients(admin, { ids: Array.from({ length: 201 }, () => randomUUID()) })).rejects.toThrow(InvalidInputError);
  });
});
