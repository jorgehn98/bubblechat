import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { getHttpTool, listTools } from "@/cores/tools";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import { createToolAction, deleteToolAction, saveToolAction, testToolAction } from "./actions";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));

// Two webhooks on two origins (two ports), and what the first one got.
const received: Array<{ url: string; authorization?: string }> = [];
const hook = (reply: number) =>
  createServer((request, response) => {
    received.push({ url: request.url ?? "", authorization: request.headers.authorization });
    request.resume();
    request.on("end", () => response.writeHead(reply, { "content-type": "text/plain" }).end("pong <b>bold</b>"));
  });
const servers: Server[] = [hook(200), hook(200)];
let first = "";
let second = "";
const urlOf = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))));
  [first, second] = [urlOf(servers[0]!), urlOf(servers[1]!)];
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});
afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  await closeDb();
});
beforeEach(() => {
  current = signedIn(admin);
  received.length = 0;
});

const schema = JSON.stringify({ type: "object", properties: { reference: { type: "string" }, quantity: { type: "integer" } }, required: ["reference"] });
const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
/** A whole post of the editor; what `over` names replaces the default of that name. */
const tool = (over: Array<[string, string]> = [], url = first): Array<[string, string]> => {
  const defaults: Array<[string, string]> = [
    ["name", "check_stock"],
    ["description", "Checks the stock of a product."],
    ["method", "POST"],
    ["url", url],
    ["timeoutSeconds", "5"],
    ["inputSchema", schema],
  ];
  const named = new Set(over.map(([name]) => name));
  return [...defaults.filter(([name]) => !named.has(name)), ...over];
};
const secret = (value: Array<[string, string]>): Array<[string, string]> => [["headers.0.name", "Authorization"], ["headers.0.secret", "on"], ...value];
const storedHeaders = async (id: string) =>
  [...(await getDb().execute<{ headers: Array<{ name: string; valueEnc?: string }> }>(sql`select headers from tol_http_tools where id = ${id}`))][0]!.headers;

/** Creates a tool through the action, which ends in a redirect to its editor: returns the id from there. */
async function create(botId: string, entries: Array<[string, string]>): Promise<string> {
  const redirected = await createToolAction(botId, {}, form(entries)).then(
    () => "",
    (error: Error) => error.message,
  );
  const id = /^redirect:\/bots\/[^/]+\/tools\/([^?]+)\?created=1$/.exec(redirected)?.[1];
  if (id === undefined) throw new Error(`not created: ${redirected}`);
  return id;
}

describe("createToolAction", () => {
  it("creates the tool off, goes to its editor, and stores a secret header encrypted and never read back", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool(secret([["headers.0.value", "Bearer s3cr3t-value"]])));

    expect(await getHttpTool(admin, id)).toMatchObject({
      botId,
      name: "check_stock",
      url: first,
      enabled: false,
      timeoutMs: 5000,
      headers: [{ name: "Authorization", secret: true, configured: true }],
    });
    expect(JSON.stringify(await getHttpTool(admin, id))).not.toContain("s3cr3t");
    expect(JSON.stringify(await storedHeaders(id))).not.toContain("s3cr3t");
  });

  it("refuses with the editor's own names and saves nothing", async () => {
    const { botId } = await seedBot();
    const state = await createToolAction(
      botId,
      {},
      form(tool([["name", "search_catalogue"], ["inputSchema", '{"type":"object","properties":{"note":{"type":"string","pattern":"^a"}}}'], ["url", "https://169.254.169.254/latest"]])),
    );

    expect(Object.keys(state.errors ?? {}).toSorted()).toStrictEqual(["inputSchema", "name", "url"]);
    expect(state.errors?.name).toBe("That is the name of a built-in tool of the agent: choose another.");
    expect(state.schemaPath).toBe("/properties/note/pattern");
    expect(state.notice).toStrictEqual({ tone: "danger", text: "Not saved: fix the fields marked in red." });
    expect(await listTools(admin, botId)).toStrictEqual([]);
  });

  it("hands no secret back when a refusal is about a header: the typed one comes back pending, still a secret", async () => {
    const { botId } = await seedBot();
    const state = await createToolAction(botId, {}, form(tool([["headers.0.name", "Host"], ["headers.0.secret", "on"], ["headers.0.value", "typed-secret"]])));

    expect(Object.keys(state.errors ?? {})).toStrictEqual(["headers.0.name"]);
    expect(state.values?.headers).toStrictEqual([{ name: "Host", secret: true, pending: true }]);
    expect(JSON.stringify(state)).not.toContain("typed-secret");
    expect(await listTools(admin, botId)).toStrictEqual([]);
  });

  it("answers an unknown or malformed bot with a 404", async () => {
    await expect(createToolAction("2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11", {}, form(tool()))).rejects.toThrow("not-found");
    await expect(createToolAction("not-a-uuid", {}, form(tool()))).rejects.toThrow("not-found");
  });
});

describe("saveToolAction", () => {
  it("keeps a saved secret when the editor posts keep and no value, replaces it when it posts one, and sends the rest back as saved", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool(secret([["headers.0.value", "Bearer one"]])));
    const [saved] = await storedHeaders(id);
    const save = (header: Array<[string, string]>) => saveToolAction(botId, id, {}, form(tool([["enabled", "on"], ...secret(header)])));

    const kept = await save([["headers.0.keep", "1"]]);
    expect(kept.notice).toStrictEqual({ tone: "success", text: "Webhook saved." });
    expect(kept.values).toMatchObject({ enabled: true, headers: [{ name: "Authorization", secret: true }], timeoutSeconds: "5" });
    expect((await storedHeaders(id))[0]?.valueEnc).toBe(saved?.valueEnc);

    await save([["headers.0.value", "Bearer two"]]);
    const [replaced] = await storedHeaders(id);
    expect(replaced?.valueEnc).toBeTruthy();
    expect(replaced?.valueEnc).not.toBe(saved?.valueEnc);
  });

  it("asks again for a secret typed in a refused save, instead of saving with the old one", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool(secret([["headers.0.value", "Bearer one"]])));
    const before = await storedHeaders(id);

    const refused = await saveToolAction(botId, id, {}, form(tool([["name", "Not a name"], ...secret([["headers.0.value", "Bearer two"]])])));
    expect(Object.keys(refused.errors ?? {})).toStrictEqual(["name"]);
    expect(refused.values?.headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);

    // The editor draws a pending secret as an empty field with no `keep`.
    const again = await saveToolAction(botId, id, {}, form(tool(secret([["headers.0.value", ""]]))));
    expect(again.notice?.tone).not.toBe("success");
    expect(Object.keys(again.errors ?? {})).toStrictEqual(["headers.0.value"]);
    expect(await storedHeaders(id)).toStrictEqual(before);
  });

  it("asks for the secrets again when the host changes: the refusal sits under the value, the secret comes back pending and nothing changed", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool(secret([["headers.0.value", "Bearer one"]])));
    const before = await storedHeaders(id);

    const state = await saveToolAction(botId, id, {}, form(tool(secret([["headers.0.keep", "1"]]), second)));

    expect(state.errors).toStrictEqual({ "headers.0.value": expect.stringContaining("no longer the one this secret was saved for") });
    expect(state.values?.url).toBe(second);
    expect(state.values?.headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);
    expect(await storedHeaders(id)).toStrictEqual(before);
    expect((await getHttpTool(admin, id)).url).toBe(first);

    // Typing the secret again saves it for the new host, and the old value never goes there.
    const typed = await saveToolAction(botId, id, {}, form(tool(secret([["headers.0.value", "Bearer fresh"]]), second)));
    expect(typed.notice?.tone).toBe("success");
    expect((await getHttpTool(admin, id)).url).toBe(second);
  });

  it("is a 404 for a tool of another bot, and changes nothing", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const id = await create(mine.botId, tool());
    await expect(saveToolAction(other.botId, id, {}, form(tool([["name", "stolen"]])))).rejects.toThrow("not-found");
    expect((await getHttpTool(admin, id)).name).toBe("check_stock");
  });
});

describe("testToolAction", () => {
  it("makes the real call with the posted input and shows its status and the response as text", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool(secret([["headers.0.value", "Bearer for-the-receiver"]])));

    const state = await testToolAction(botId, id, {}, form([["input", '{"reference":"A-1"}']]));

    expect(state.result).toMatchObject({ ok: true, status: 200, preview: "pong <b>bold</b>" });
    expect(received).toHaveLength(1);
    expect(received[0]?.authorization).toBe("Bearer for-the-receiver");
  });

  it("sends nothing when the input is not a JSON object or does not fit the schema, and says which property", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool());

    expect((await testToolAction(botId, id, {}, form([["input", "{ nope"]]))).inputError).toBe("The input must be a valid JSON object.");
    expect((await testToolAction(botId, id, {}, form([["input", "[1]"]]))).inputError).toBe("The input must be a valid JSON object.");
    const state = await testToolAction(botId, id, {}, form([["input", '{"quantity":"many"}']]));
    expect(state.result?.issues?.toSorted((a, b) => a.field.localeCompare(b.field))).toStrictEqual([
      { field: "quantity", text: "wrong type" },
      { field: "reference", text: "missing" },
    ]);
    expect(received).toHaveLength(0);
  });

  it("is a 404 for a tool of another bot", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const id = await create(mine.botId, tool());
    await expect(testToolAction(other.botId, id, {}, form([["input", "{}"]]))).rejects.toThrow("not-found");
    expect(received).toHaveLength(0);
  });
});

describe("deleteToolAction", () => {
  it("deletes the tool and goes back to the bot's Agente tab", async () => {
    const { botId } = await seedBot();
    const id = await create(botId, tool());
    await expect(deleteToolAction(botId, id, new FormData())).rejects.toThrow(`redirect:/bots/${botId}?tab=agent&deleted=webhook`);
    expect(await listTools(admin, botId)).toStrictEqual([]);
  });

  it("is a 404 for a tool of another bot, and deletes nothing", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const id = await create(mine.botId, tool());
    await expect(deleteToolAction(other.botId, id, new FormData())).rejects.toThrow("not-found");
    expect(await listTools(admin, mine.botId)).toHaveLength(1);
  });
});

describe("who may use the actions", () => {
  it("is the admin's alone: a client user gets a 404 and changes nothing, and an anonymous one a redirect", async () => {
    const seeded = await seedBot();
    const id = await create(seeded.botId, tool());
    const posted = () => form(tool([["name", "renamed"]]));

    current = signedIn(seeded.client);
    await expect(createToolAction(seeded.botId, {}, posted())).rejects.toThrow("not-found");
    await expect(saveToolAction(seeded.botId, id, {}, posted())).rejects.toThrow("not-found");
    await expect(testToolAction(seeded.botId, id, {}, form([["input", '{"reference":"A-1"}']]))).rejects.toThrow("not-found");
    await expect(deleteToolAction(seeded.botId, id, new FormData())).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(saveToolAction(seeded.botId, id, {}, posted())).rejects.toThrow("redirect:/login");

    current = signedIn(admin);
    expect(await listTools(admin, seeded.botId)).toMatchObject([{ name: "check_stock" }]);
    expect(received).toHaveLength(0);
  });
});
