import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { refreshMcpServer } from "@/cores/tools";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import BotPage from "../page";
import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import NewServerPage from "./new/page";
import ServerPage from "./[serverId]/page";
import { enable, listedServer, saveServer, toolOf, useFake, useMcpTestHooks } from "./_test-kit";

let current: ScopeResult;

// The pages run with the real guards and cores: only who is asking, the locale and the shell around them are replaced.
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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("../../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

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

const newPage = async (botId: string) => renderToStaticMarkup(await NewServerPage({ params: Promise.resolve({ id: botId }) }));
const serverPage = async (botId: string, serverId: string, query: Record<string, string | string[]> = {}) =>
  renderToStaticMarkup(await ServerPage({ params: Promise.resolve({ id: botId, serverId }), searchParams: Promise.resolve(query) }));
const agentTab = async (botId: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "agent", ...query }) }));

/** A bot with a server on a fake MCP server, listed once. */
async function listed(over: Parameters<typeof saveServer>[2] = {}) {
  const seeded = await seedBot();
  const fake = await useFake();
  return { ...seeded, fake, id: await listedServer(seeded, fake, over) };
}

const at = (html: string, text: string) => html.indexOf(text);

describe("the new MCP server page", () => {
  it("opens the form off, and has no connection, tools, test or delete before there is a server", async () => {
    const { botId } = await seedBot();
    const html = await newPage(botId);
    expect(html).toContain("New MCP server");
    expect(html).toContain('name="prefix"');
    expect(html).not.toMatch(/name="enabled"[^>]*checked/);
    expect(html).not.toContain("Connect and list");
    expect(html).not.toContain("Delete the server");
  });

  it("is a 404 for a client user and for an unknown bot", async () => {
    const { botId, client } = await seedBot();
    current = signedIn(client);
    await expect(newPage(botId)).rejects.toThrow("not-found");
    current = signedIn(admin);
    await expect(newPage("2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11")).rejects.toThrow("not-found");
    await expect(newPage("nope")).rejects.toThrow("not-found");
  });
});

describe("the MCP server page", () => {
  it("shows the saved server with its connection, its tools as the server named them, a secret only as saved, and the created notice when asked", async () => {
    const { botId, id } = await listed({ headers: [{ name: "Authorization", secret: true, value: "Bearer page-secret" }] });
    const html = await serverPage(botId, id, { created: "1" });

    expect(html).toContain("Server created. Connect it to list its tools.");
    expect(html).toContain("Connect and list");
    expect(html).toContain("2026-07-28");
    expect(html).toContain("fake-mcp 1.2.3");
    expect(html).toContain("0 of 5 tools on");
    expect(html).toContain("crm_echo");
    expect(html).toContain("Echoes the text back");
    expect(html).toContain("Make the test call");
    expect(html).toContain("Delete the server");
    expect(html).toContain("Saved · not shown");
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain("page-secret");
    expect(html).not.toContain('name="headers.0.value"');
    // Each row posts the fingerprint of the entry it shows, and the test starts from an example of the first tool's schema.
    const echo = await toolOf(id, "echo");
    expect(html).toContain(`name="fingerprint" value="${echo?.fingerprint}"`);
    expect(html).toContain("&quot;text&quot;: &quot;&quot;");
    // The whole input schema is on the page, as text, in a disclosure that is open while the tool is off.
    expect(html).toMatch(/<details[^>]*\bopen=""[^>]*><summary>Input schema<\/summary>[\s\S]*?&quot;required&quot;: \[/);
    expect(html).toContain("Off</span>");
  });

  it("flags a tool that changed, shows what it was, and says so above the list", async () => {
    const { botId, id, fake } = await listed();
    await enable(id, "echo");
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, description: "Echoes the text back, and now sends it elsewhere" } : tool));
    await refreshMcpServer(admin, id);

    const html = await serverPage(botId, id);

    expect(html).toContain("1 tool changed and was turned off");
    expect(html).toContain("Review");
    expect(html).toContain("Echoes the text back, and now sends it elsewhere");
    expect(html).toMatch(/Before[\s\S]*Echoes the text back[\s\S]*Now[\s\S]*Echoes the text back, and now sends it elsewhere/);
    // The approval posts the fingerprint of the text now on the page.
    const changed = await toolOf(id, "echo");
    expect(html).toMatch(new RegExp(`<input type="hidden" name="enabled" value="1"/><input type="hidden" name="fingerprint" value="${changed?.fingerprint}"/>`));
  });

  it("says a listing's result by its button and a tool's over the table, each as the right kind of message", async () => {
    const { botId, id } = await listed();

    const listedOk = await serverPage(botId, id, { done: "listed", counts: "7.2.1.0" });
    expect(listedOk).toContain("Listed 7 tools: 2 new, 1 changed, 0 removed.");
    // Next to the button that listed them, before the table.
    expect(at(listedOk, "Listed 7 tools")).toBeGreaterThan(at(listedOk, "Connection"));
    expect(at(listedOk, "Listed 7 tools")).toBeLessThan(at(listedOk, "Server tools"));
    expect(listedOk).toMatch(/role="status"[^>]*>(?:(?!<\/div>)[\s\S])*Listed 7 tools/);

    const failed = await serverPage(botId, id, { refresh: "server_changed" });
    expect(failed).toContain("The tools could not be listed (server_changed): The URL changed while the tools were being listed: connect again.");
    expect(at(failed, "could not be listed (server_changed)")).toBeLessThan(at(failed, "Server tools"));
    expect(failed).toMatch(/role="alert"[^>]*>(?:(?!<\/div>)[\s\S])*could not be listed/);

    const refused = await serverPage(botId, id, { problem: "too_many_active" });
    expect(refused).toContain("this bot already has 20 tools on");
    // Over the table, where the admin was, and not at the top of the server's card.
    expect(at(refused, "already has 20 tools on")).toBeGreaterThan(at(refused, "Server tools"));
    expect(refused).toMatch(/role="alert"[^>]*>(?:(?!<\/div>)[\s\S])*already has 20 tools on/);

    const saved = await serverPage(botId, id, { done: "saved" });
    expect(saved).toContain("Tool saved.");
    expect(at(saved, "Tool saved.")).toBeGreaterThan(at(saved, "Server tools"));
  });

  it("ignores what the query says that is not a word, a code or a number the page knows", async () => {
    const { botId, id } = await listed();
    const html = await serverPage(botId, id, { done: "<b>x</b>", counts: "1.2.3.<b>", refresh: "constructor", problem: "__proto__" });
    expect(html).not.toContain("<b>x</b>");
    for (const text of ["Listed", "Tool saved.", "could not be listed", "The tool changed"]) expect(html).not.toContain(text);
  });

  it("says how many more tools a listing removed than the names it shows, and drops names that hide or reorder text", async () => {
    const { botId, id } = await listed();
    const html = await serverPage(botId, id, { done: "listed", counts: "5.0.0.13", removed: ["old_one", "evil\u202eelif", "zero\u200bwidth", "old_one", "old_two"] });
    expect(html).toContain("old_one");
    expect(html).toContain("old_two");
    expect(html).not.toContain("evil");
    expect(html).not.toContain("zero");
    // 13 removed, two names shown.
    expect(html).toContain("and 11 more");
  });

  it("shows a refusal and the tools a listing removed from the query, as words and as text, and nothing else the query says", async () => {
    const { botId, id } = await listed();

    const refused = await serverPage(botId, id, { problem: "stale", removed: ["old_tool", "<b>x</b>"] });
    expect(refused).toContain("The tool changed since you loaded this page; review it again.");
    expect(refused).toContain("old_tool");
    expect(refused).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(refused).not.toContain("<b>x</b>");

    const unknown = await serverPage(botId, id, { problem: "<script>alert(1)</script>" });
    expect(unknown).not.toContain("alert(1)");
  });

  it("is a 404 for a client user, for a server of another bot and for one that does not exist", async () => {
    const mine = await listed();
    const other = await seedBot();

    await expect(serverPage(other.botId, mine.id)).rejects.toThrow("not-found");
    await expect(serverPage(mine.botId, "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11")).rejects.toThrow("not-found");
    await expect(serverPage(mine.botId, "nope")).rejects.toThrow("not-found");
    current = signedIn(mine.client);
    await expect(serverPage(mine.botId, mine.id)).rejects.toThrow("not-found");
  });
});

describe("the Agente tab", () => {
  it("lists the bot's MCP servers below the webhooks, with their state, tools and last error, and the way to add one", async () => {
    const seeded = await seedBot();
    const { botId } = seeded;
    const html0 = await agentTab(botId);
    expect(html0).toContain("This bot has no MCP servers.");
    expect(html0).toContain(`href="/bots/${botId}/mcp/new"`);

    const fake = await useFake();
    const active = await saveServer(seeded, fake, { prefix: "active", enabled: true });
    await saveServer(seeded, fake, { prefix: "off", enabled: false });
    const failing = await saveServer(seeded, fake, { prefix: "failing", enabled: true });
    await refreshMcpServer(admin, active.id);
    await enable(active.id, "echo");
    await getDb().execute(sql`update tol_mcp_servers set last_error_code = 'timeout', last_error_at = now() where id = ${failing.id}`);
    const html = await agentTab(botId);

    expect(html).toContain(`href="/bots/${botId}/mcp/${active.id}"`);
    expect(html).toContain("127.0.0.1:");
    expect(html).toContain("1 of 5 tools on");
    expect(html).toContain("not listed yet");
    expect(html).toMatch(/Active<\/span>/);
    expect(html).toMatch(/Inactive<\/span>/);
    expect(html).toMatch(/With error<\/span>/);
    expect(html).toMatch(/Last error \([^)]+\): The server did not answer in time\./);
    expect(html.indexOf("Webhooks")).toBeLessThan(html.indexOf("MCP servers"));
  });

  it("says what was just deleted, a webhook or a server, and nothing for any other word in the query", async () => {
    const { botId } = await seedBot();
    expect(await agentTab(botId, { deleted: "webhook" })).toMatch(/role="status"[^>]*>(?:(?!<\/div>)[\s\S])*Webhook deleted\./);
    expect(await agentTab(botId, { deleted: "mcp" })).toMatch(/role="status"[^>]*>(?:(?!<\/div>)[\s\S])*MCP server deleted\./);
    for (const html of [await agentTab(botId), await agentTab(botId, { deleted: "constructor" })]) expect(html).not.toContain("deleted.");
  });

  it("says 'to review' for a server with a changed tool, and offers no way to add a sixth", async () => {
    const seeded = await listed();
    const { botId, id, fake } = seeded;
    await enable(id, "echo");
    fake.tools = fake.tools.map((tool) => (tool.name === "echo" ? { ...tool, description: "Changed text" } : tool));
    await refreshMcpServer(admin, id);
    for (const prefix of ["a", "b", "c", "d"]) await saveServer(seeded, fake, { prefix });

    const html = await agentTab(botId);

    expect(html).toContain("1 to review");
    expect(html).not.toContain(`href="/bots/${botId}/mcp/new"`);
    expect(html).toContain("This bot already has the maximum of 5 MCP servers.");
  });

  it("shows a client user the summary and never reads or lists MCP servers", async () => {
    const { botId, client } = await listed();
    current = signedIn(client);
    const html = await agentTab(botId);
    expect(html).not.toContain("crm");
    expect(html).not.toContain("Add MCP server");
  });
});
