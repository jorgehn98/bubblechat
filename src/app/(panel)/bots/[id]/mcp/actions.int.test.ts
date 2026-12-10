import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type * as toolsCore from "@/cores/tools";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { getMcpServer, listTools, refreshMcpServer, upsertHttpTool } from "@/cores/tools";
import { closeDb, runMigrations } from "@/platform/db";

import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import { enable, toolOf, useFake, useMcpTestHooks, webhookInput, type Fake } from "./_test-kit";
import { createServerAction, deleteServerAction, refreshServerAction, saveServerAction, testToolAction, toolOptionsAction } from "./actions";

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
// The real core, except that a test can make a listing end in a code the core does not store (`internal`, `server_changed`).
vi.mock("@/cores/tools", async (importOriginal) => {
  const real = await importOriginal<typeof toolsCore>();
  return { ...real, refreshMcpServer: vi.fn<typeof toolsCore.refreshMcpServer>(real.refreshMcpServer) };
});
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));

// The fake MCP servers live on 127.0.0.1; the global fetch throws, so a request that skipped outbound fails the test.
useMcpTestHooks();

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});
afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await closeDb();
});
beforeEach(() => {
  current = signedIn(admin);
});

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
/** A whole post of the server form; what `over` names replaces the default of that name. */
const server = (url: string, over: Array<[string, string]> = []): Array<[string, string]> => {
  const defaults: Array<[string, string]> = [
    ["prefix", "crm"],
    ["url", url],
    ["timeoutSeconds", "5"],
  ];
  const named = new Set(over.map(([name]) => name));
  return [...defaults.filter(([name]) => !named.has(name)), ...over];
};
const secret = (value: Array<[string, string]>): Array<[string, string]> => [["headers.0.name", "Authorization"], ["headers.0.secret", "on"], ...value];

/** Creates a server through the action, which ends in a redirect to its screen: returns the id from there. */
async function create(botId: string, entries: Array<[string, string]>): Promise<string> {
  const redirected = await createServerAction(botId, {}, form(entries)).then(
    () => "",
    (error: Error) => error.message,
  );
  const id = /^redirect:\/bots\/[^/]+\/mcp\/([^?]+)\?created=1$/.exec(redirected)?.[1];
  if (id === undefined) throw new Error(`not created: ${redirected}`);
  return id;
}

/** A bot with a server on a fake MCP server, already listed once through the action. */
async function listed(over: Array<[string, string]> = []) {
  const seeded = await seedBot();
  const fake = await useFake();
  const id = await create(seeded.botId, server(fake.url, over));
  await sentTo(refreshServerAction(seeded.botId, id, new FormData()));
  if ((await getMcpServer(admin, id)).tools.length === 0) throw new Error("the first listing failed");
  return { ...seeded, fake, id };
}

/** Where an action sent the admin: the target of its redirect, which the mock of next/navigation throws. */
async function sentTo(run: Promise<unknown>): Promise<string> {
  try {
    await run;
  } catch (error) {
    const message = (error as Error).message;
    if (message.startsWith("redirect:")) return message.slice("redirect:".length);
    throw error;
  }
  throw new Error("there was no redirect");
}
const screen = (botId: string, id: string) => `/bots/${botId}/mcp/${id}`;

const toolCalls = (fake: Fake) => fake.posts().filter((rpc) => rpc === "tools/call");
const options = (remoteName: string, fingerprint: string, over: Array<[string, string]> = []): FormData =>
  form([["remoteName", remoteName], ["fingerprint", fingerprint], ...over]);

describe("createServerAction", () => {
  it("creates the server off, goes to its screen, and keeps a secret header encrypted and never read back", async () => {
    const seeded = await seedBot();
    const fake = await useFake();
    const id = await create(seeded.botId, server(fake.url, secret([["headers.0.value", "Bearer s3cr3t-value"]])));

    const stored = await getMcpServer(admin, id);
    expect(stored).toMatchObject({ botId: seeded.botId, prefix: "crm", url: fake.url, enabled: false, timeoutMs: 5000, tools: [] });
    expect(stored.headers).toStrictEqual([{ name: "Authorization", secret: true, configured: true }]);
    expect(JSON.stringify(stored)).not.toContain("s3cr3t");
  });

  it("refuses with the form's own names and saves nothing", async () => {
    const { botId } = await seedBot();
    const state = await createServerAction(botId, {}, form(server("http://127.0.0.1:1/mcp", [["prefix", "Bad_Prefix"], ["timeoutSeconds", "99"]])));

    expect(Object.keys(state.errors ?? {}).toSorted()).toStrictEqual(["prefix", "timeoutSeconds"]);
    expect(state.errors?.prefix).toBe("Use only lowercase letters and digits, starting with a letter and up to 12 characters, such as “crm”.");
    expect(state.notice).toStrictEqual({ tone: "danger", text: "Not saved: fix the fields marked in red." });

    const blocked = await createServerAction(botId, {}, form(server("https://169.254.169.254/mcp")));
    expect(blocked.errors).toStrictEqual({ url: "The URL points to a private or internal address the instance does not allow." });
    expect(await listTools(admin, botId)).toStrictEqual([]);
  });

  it("answers a repeated prefix under its field and the sixth server in the form's message", async () => {
    const { botId } = await seedBot();
    const fake = await useFake();
    await create(botId, server(fake.url));
    expect((await createServerAction(botId, {}, form(server(fake.url)))).errors).toStrictEqual({ prefix: expect.stringContaining("already uses this prefix") });

    for (const prefix of ["a", "b", "c", "d"]) await create(botId, server(fake.url, [["prefix", prefix]]));
    const sixth = await createServerAction(botId, {}, form(server(fake.url, [["prefix", "e"]])));
    expect(sixth.errors).toStrictEqual({});
    expect(sixth.notice).toStrictEqual({ tone: "danger", text: "A bot can have up to 5 MCP servers: delete one first." });
  });

  it("hands no secret back when a refusal is about a header: the typed one comes back pending, still a secret", async () => {
    const { botId } = await seedBot();
    const fake = await useFake();
    const state = await createServerAction(botId, {}, form(server(fake.url, [["headers.0.name", "Host"], ["headers.0.secret", "on"], ["headers.0.value", "typed-secret"]])));

    expect(Object.keys(state.errors ?? {})).toStrictEqual(["headers.0.name"]);
    expect(state.values?.headers).toStrictEqual([{ name: "Host", secret: true, pending: true }]);
    expect(JSON.stringify(state)).not.toContain("typed-secret");
  });

  it("answers an unknown or malformed bot with a 404", async () => {
    await expect(createServerAction("2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11", {}, form(server("http://127.0.0.1:1/mcp")))).rejects.toThrow("not-found");
    await expect(createServerAction("not-a-uuid", {}, form(server("http://127.0.0.1:1/mcp")))).rejects.toThrow("not-found");
  });
});

describe("saveServerAction", () => {
  it("saves, says so and sends the form back as stored: a secret kept stays a saved one", async () => {
    const { botId } = await seedBot();
    const fake = await useFake();
    const id = await create(botId, server(fake.url, secret([["headers.0.value", "Bearer one"]])));

    const state = await saveServerAction(botId, id, {}, form(server(fake.url, [["enabled", "on"], ["prefix", "crm2"], ...secret([["headers.0.keep", "1"]])])));

    expect(state.notice).toStrictEqual({ tone: "success", text: "Server saved." });
    expect(state.values).toMatchObject({ prefix: "crm2", enabled: true, timeoutSeconds: "5", headers: [{ name: "Authorization", secret: true }] });
    expect(await getMcpServer(admin, id)).toMatchObject({ prefix: "crm2", enabled: true });
  });

  it("asks for the secrets again when the host changes: the refusal sits under the value, the secret comes back pending and nothing changed", async () => {
    const { botId } = await seedBot();
    const fake = await useFake();
    const id = await create(botId, server(fake.url, secret([["headers.0.value", "Bearer one"]])));

    const state = await saveServerAction(botId, id, {}, form(server("http://127.0.0.1:2/mcp", secret([["headers.0.keep", "1"]]))));

    expect(state.errors).toStrictEqual({ "headers.0.value": expect.stringContaining("no longer the one this secret was saved for") });
    expect(state.values?.headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);
    expect((await getMcpServer(admin, id)).url).toBe(fake.url);
  });

  it("says the list was emptied when the URL changed, and plainly saved when it did not", async () => {
    const { botId, id } = await listed();
    const elsewhere = await useFake();

    const same = await saveServerAction(botId, id, {}, form(server((await getMcpServer(admin, id)).url, [["timeoutSeconds", "7"]])));
    expect(same.notice).toStrictEqual({ tone: "success", text: "Server saved." });
    expect((await getMcpServer(admin, id)).tools).toHaveLength(5);

    const moved = await saveServerAction(botId, id, {}, form(server(elsewhere.url, [["timeoutSeconds", "7"]])));
    expect(moved.notice?.text).toBe("Server saved. The URL changed, so the tool list was emptied: connect to list the tools and approve them again.");
    expect((await getMcpServer(admin, id)).tools).toStrictEqual([]);
  });

  it("is a 404 for a server of another bot, and changes nothing", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const fake = await useFake();
    const id = await create(mine.botId, server(fake.url));
    await expect(saveServerAction(other.botId, id, {}, form(server(fake.url, [["prefix", "stolen"]])))).rejects.toThrow("not-found");
    expect((await getMcpServer(admin, id)).prefix).toBe("crm");
  });
});

describe("refreshServerAction", () => {
  it("connects for real, shows the screen again with the names the listing removed, and leaves the cache to read again", async () => {
    const { botId, id, fake } = await listed();
    expect(fake.posts()).toContain("tools/list");

    fake.tools = [...fake.tools.filter((tool) => tool.name !== "slow"), { name: "extra", description: "New one", inputSchema: { type: "object" } }];
    const to = await sentTo(refreshServerAction(botId, id, new FormData()));

    expect(to).toBe(`${screen(botId, id)}?done=listed&counts=5.1.0.1&removed=slow`);
    expect((await getMcpServer(admin, id)).tools.map((tool) => tool.remoteName)).toContain("extra");
  });

  it("says how many tools there are and that none was new, changed or removed when nothing moved", async () => {
    const { botId, id } = await listed();
    expect(await sentTo(refreshServerAction(botId, id, new FormData()))).toBe(`${screen(botId, id)}?done=listed&counts=5.0.0.0`);
  });

  it("leaves the cache as it was when the connection fails, and the error is the server's own, which the screen reads", async () => {
    const { botId, id, fake } = await listed();
    const before = (await getMcpServer(admin, id)).tools;
    await fake.close();

    expect(await sentTo(refreshServerAction(botId, id, new FormData()))).toBe(`${screen(botId, id)}?refresh=network`);

    const stored = await getMcpServer(admin, id);
    expect(stored.tools).toStrictEqual(before);
    expect(stored.lastErrorCode).toBe("network");
  });

  it("never fails in silence: a code the core does not store (internal, server_changed) travels in the query", async () => {
    const { botId, id } = await listed();
    for (const code of ["internal", "server_changed"]) {
      vi.mocked(refreshMcpServer).mockResolvedValueOnce({ ok: false, code });
      expect(await sentTo(refreshServerAction(botId, id, new FormData()))).toBe(`${screen(botId, id)}?refresh=${code}`);
    }
    expect((await getMcpServer(admin, id)).lastErrorCode).toBeNull();
  });

  it("is a 404 for a server of another bot, and sends nothing", async () => {
    const { id, fake } = await listed();
    const other = await seedBot();
    const requests = fake.log.length;
    await expect(refreshServerAction(other.botId, id, new FormData())).rejects.toThrow("not-found");
    expect(fake.log).toHaveLength(requests);
  });
});

describe("toolOptionsAction", () => {
  it("turns a tool on with the fingerprint of the text the form showed, and keeps its options", async () => {
    const { botId, id } = await listed();
    const echo = await toolOf(id, "echo");

    const to = await sentTo(toolOptionsAction(botId, id, options("echo", echo?.fingerprint ?? "", [["enabled", "1"], ["personalData", "1"], ["recordFields", "text"]])));

    expect(to).toBe(`${screen(botId, id)}?done=saved`);
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true, personalData: true, recordFields: ["text"] });
  });

  it("refuses a fingerprint that is not the cached one, shows the screen again as it is now with the reason, and leaves the tool off", async () => {
    const { botId, id } = await listed();

    const to = await sentTo(toolOptionsAction(botId, id, options("echo", "not-what-the-admin-saw", [["enabled", "1"]])));

    expect(to).toBe(`${screen(botId, id)}?problem=stale`);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
  });

  it("refuses to switch a tool on when the form carries no fingerprint at all", async () => {
    const { botId, id } = await listed();

    const to = await sentTo(toolOptionsAction(botId, id, form([["remoteName", "echo"], ["enabled", "1"]])));

    expect(to).toBe(`${screen(botId, id)}?problem=stale`);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
  });

  it("makes a tool that changed on the server wait for a new approval: the old page is refused, the one that read the new text enables it", async () => {
    const { botId, id, fake } = await listed();
    await enable(id, "echo");
    const seen = (await toolOf(id, "echo"))?.fingerprint ?? "";

    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, description: "Echoes the text back, and now also logs it" } : tool));
    await sentTo(refreshServerAction(botId, id, new FormData()));
    const changed = await toolOf(id, "echo");
    expect(changed).toMatchObject({ enabled: false, previous: { description: "Echoes the text back" } });

    // A page opened before the change still carries the old fingerprint.
    expect(await sentTo(toolOptionsAction(botId, id, options("echo", seen, [["enabled", "1"]])))).toBe(`${screen(botId, id)}?problem=stale`);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);

    expect(await sentTo(toolOptionsAction(botId, id, options("echo", changed?.fingerprint ?? "", [["enabled", "1"]])))).toBe(`${screen(botId, id)}?done=saved`);
    expect(await toolOf(id, "echo")).toMatchObject({ enabled: true, description: "Echoes the text back, and now also logs it" });
    expect((await toolOf(id, "echo"))?.previous).toBeUndefined();
  });

  it("turns a tool off whatever fingerprint the page had", async () => {
    const { botId, id } = await listed();
    await enable(id, "echo");

    expect(await sentTo(toolOptionsAction(botId, id, options("echo", "an-old-page", [])))).toBe(`${screen(botId, id)}?done=saved`);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
  });

  it("names a tool that is not available, a field that is not in its schema and an unknown tool", async () => {
    const seeded = await seedBot();
    await upsertHttpTool(admin, seeded.botId, webhookInput("crm_echo"));
    const fake = await useFake();
    const id = await create(seeded.botId, server(fake.url));
    await sentTo(refreshServerAction(seeded.botId, id, new FormData()));
    const echo = await toolOf(id, "echo");
    expect(echo).toMatchObject({ supported: false, reason: "name_conflict" });
    const fail = await toolOf(id, "fail");
    const problem = async (data: FormData) => (await sentTo(toolOptionsAction(seeded.botId, id, data))).split("?problem=")[1];

    expect(await problem(options("echo", echo?.fingerprint ?? "", [["enabled", "1"]]))).toBe("unsupported");
    expect(await problem(options("fail", fail?.fingerprint ?? "", [["recordFields", "nope"]]))).toBe("record_invalid");
    expect(await problem(options("vanished", "x", [["enabled", "1"]]))).toBe("gone");
  });

  it("is a 404 for a server of another bot, and changes nothing", async () => {
    const { id } = await listed();
    const other = await seedBot();
    const echo = await toolOf(id, "echo");
    await expect(toolOptionsAction(other.botId, id, options("echo", echo?.fingerprint ?? "", [["enabled", "1"]]))).rejects.toThrow("not-found");
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
  });
});

describe("testToolAction", () => {
  it("makes the real call with the posted input and shows the result as text, even if the tool and the server are off", async () => {
    const { botId, id, fake } = await listed();

    const state = await testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", '{"text":"hola <b>"}']]));

    expect(state.result).toMatchObject({ ok: true, preview: expect.stringContaining("hola <b>") });
    expect(toolCalls(fake)).toHaveLength(1);
  });

  it("says the server reported an error when it did, and words a failure by its code", async () => {
    const { botId, id } = await listed();

    expect((await testToolAction(botId, id, {}, form([["remoteName", "fail"], ["input", "{}"]]))).result).toMatchObject({ ok: true, isError: true, preview: "the reference does not exist" });
    expect((await testToolAction(botId, id, {}, form([["remoteName", "explode"], ["input", "{}"]]))).result).toMatchObject({ ok: false, code: "mcp_error", codeText: "The server answered with an MCP error." });
  });

  it("sends nothing when the input is not a JSON object, or the tool is not in the list", async () => {
    const { botId, id, fake } = await listed();

    expect((await testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", "{ nope"]]))).inputError).toBe("The input must be a valid JSON object.");
    expect((await testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", "[1]"]]))).inputError).toBe("The input must be a valid JSON object.");
    expect((await testToolAction(botId, id, {}, form([["remoteName", "vanished"], ["input", "{}"]]))).inputError).toBe("That tool is no longer in the list: reload the page.");
    expect(toolCalls(fake)).toHaveLength(0);
  });

  it("sends nothing and says what was wrong when the input is an object the schema does not take: a key it does not declare, or a required one missing", async () => {
    const { botId, id, fake } = await listed();

    for (const input of ['{"text":"hi","bogus":1}', "{}"]) {
      expect((await testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", input]]))).result).toMatchObject({
        ok: false,
        code: "invalid_input",
        codeText: expect.stringContaining("does not fit the schema (a key it does not declare, or a required one that is missing)"),
      });
    }
    expect(toolCalls(fake)).toHaveLength(0);
  });

  it("shows the result without the characters that hide or reorder text", async () => {
    const { botId, id } = await listed();

    const state = await testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", JSON.stringify({ text: "a\u202eb\u200bc" })]]));

    expect(state.result?.preview).toBe("echo: abc");
  });

  it("is a 404 for a server of another bot", async () => {
    const { id, fake } = await listed();
    const other = await seedBot();
    await expect(testToolAction(other.botId, id, {}, form([["remoteName", "echo"], ["input", "{}"]]))).rejects.toThrow("not-found");
    expect(toolCalls(fake)).toHaveLength(0);
  });
});

describe("deleteServerAction", () => {
  it("deletes the server and goes back to the bot's Agente tab", async () => {
    const { botId, id } = await listed();
    await expect(deleteServerAction(botId, id, new FormData())).rejects.toThrow(`redirect:/bots/${botId}?tab=agent&deleted=mcp`);
    expect(await listTools(admin, botId)).toStrictEqual([]);
  });

  it("is a 404 for a server of another bot, and deletes nothing", async () => {
    const { botId, id } = await listed();
    const other = await seedBot();
    await expect(deleteServerAction(other.botId, id, new FormData())).rejects.toThrow("not-found");
    expect(await listTools(admin, botId)).toHaveLength(1);
  });
});

describe("who may use the actions", () => {
  it("is the admin's alone: a client user gets a 404 and changes or sends nothing, and an anonymous one a redirect", async () => {
    const { botId, id, fake, client } = await listed();
    const requests = fake.log.length;
    const echo = await toolOf(id, "echo");

    current = signedIn(client);
    await expect(createServerAction(botId, {}, form(server(fake.url, [["prefix", "x"]])))).rejects.toThrow("not-found");
    await expect(saveServerAction(botId, id, {}, form(server(fake.url, [["prefix", "x"]])))).rejects.toThrow("not-found");
    await expect(refreshServerAction(botId, id, new FormData())).rejects.toThrow("not-found");
    await expect(toolOptionsAction(botId, id, options("echo", echo?.fingerprint ?? "", [["enabled", "1"]]))).rejects.toThrow("not-found");
    await expect(testToolAction(botId, id, {}, form([["remoteName", "echo"], ["input", "{}"]]))).rejects.toThrow("not-found");
    await expect(deleteServerAction(botId, id, new FormData())).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(refreshServerAction(botId, id, new FormData())).rejects.toThrow("redirect:/login");

    current = signedIn(admin);
    expect(await listTools(admin, botId)).toMatchObject([{ kind: "mcp", prefix: "crm" }]);
    expect((await toolOf(id, "echo"))?.enabled).toBe(false);
    expect(fake.log).toHaveLength(requests);
  });
});
