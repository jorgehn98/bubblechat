import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { upsertHttpTool } from "@/cores/tools";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import BotPage from "../page";
import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import NewToolPage from "./new/page";
import ToolPage from "./[toolId]/page";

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

const schema = JSON.stringify({ type: "object", properties: { reference: { type: "string" } }, required: ["reference"] });
const make = (botId: string, name: string, over: Partial<Parameters<typeof upsertHttpTool>[2]> = {}) =>
  upsertHttpTool(admin, botId, {
    name,
    description: "Checks the stock.",
    url: "http://127.0.0.1:9/hook",
    method: "POST",
    headers: [{ name: "Authorization", secret: true, value: "Bearer page-secret" }],
    inputSchema: schema,
    contextFields: { conversation: "conversation_id" },
    personalData: false,
    recordFields: ["reference"],
    enabled: true,
    ...over,
  });

const newPage = async (botId: string) => renderToStaticMarkup(await NewToolPage({ params: Promise.resolve({ id: botId }) }));
const toolPage = async (botId: string, toolId: string, query: Record<string, string> = {}) =>
  renderToStaticMarkup(await ToolPage({ params: Promise.resolve({ id: botId, toolId }), searchParams: Promise.resolve(query) }));
const agentTab = async (botId: string) => renderToStaticMarkup(await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "agent" }) }));

describe("the new webhook page", () => {
  it("opens the editor off, with the example schema, and has no test or delete before there is a tool", async () => {
    const { botId } = await seedBot();
    const html = await newPage(botId);
    expect(html).toContain("New webhook");
    expect(html).toContain('name="inputSchema"');
    expect(html).toContain("Use the example");
    expect(html).not.toMatch(/name="enabled"[^>]*checked/);
    expect(html).not.toContain("Make the test call");
    expect(html).not.toContain("Delete the webhook");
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

describe("the webhook editor page", () => {
  it("shows the saved tool with its test and delete, a secret only as saved, and the created notice when asked", async () => {
    const { botId } = await seedBot();
    const { id } = await make(botId, "check_stock");
    const html = await toolPage(botId, id, { created: "1" });

    expect(html).toContain("check_stock");
    expect(html).toContain("Webhook created. You can test it now.");
    expect(html).toContain("Make the test call");
    expect(html).toContain("Delete the webhook");
    expect(html).toContain("Saved · not shown");
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain("page-secret");
    expect(html).not.toContain('name="headers.0.value"');
    // The test's input starts from a sample of the saved schema.
    expect(html).toContain("&quot;reference&quot;: &quot;example&quot;");
    expect(html).toMatch(/name="recordFields" checked="" value="reference"/);
  });

  it("is a 404 for a client user, for a tool of another bot and for one that does not exist", async () => {
    const mine = await seedBot();
    const other = await seedBot();
    const { id } = await make(mine.botId, "check_stock");

    await expect(toolPage(other.botId, id)).rejects.toThrow("not-found");
    await expect(toolPage(mine.botId, "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11")).rejects.toThrow("not-found");
    await expect(toolPage(mine.botId, "nope")).rejects.toThrow("not-found");
    current = signedIn(mine.client);
    await expect(toolPage(mine.botId, id)).rejects.toThrow("not-found");
  });
});

describe("the Agente tab", () => {
  it("lists the bot's webhooks under the built-in tools, with their state and last error, and the way to add one", async () => {
    const { botId } = await seedBot();
    expect(await agentTab(botId)).toContain("This bot has no webhooks.");

    const active = await make(botId, "active_one");
    await make(botId, "off_one", { enabled: false });
    const failing = await make(botId, "failing_one");
    await getDb().execute(sql`update tol_http_tools set last_error_code = 'timeout', last_error_at = now() where id = ${failing.id}`);
    const html = await agentTab(botId);

    expect(html).toContain(`href="/bots/${botId}/tools/${active.id}"`);
    expect(html).toContain(`href="/bots/${botId}/tools/new"`);
    expect(html).toContain("POST · 127.0.0.1:9");
    expect(html).toMatch(/Active<\/span>/);
    expect(html).toMatch(/Inactive<\/span>/);
    expect(html).toMatch(/With error<\/span>/);
    expect(html).toMatch(/Last error \([^)]+\): The server did not answer in time\./);
    expect(html.indexOf("Built-in tools")).toBeLessThan(html.indexOf("Webhooks"));
  });

  it("shows a client user the summary and never reads or lists webhooks", async () => {
    const { botId, client } = await seedBot();
    await make(botId, "check_stock");
    current = signedIn(client);
    const html = await agentTab(botId);
    expect(html).not.toContain("check_stock");
    expect(html).not.toContain("Add webhook");
  });
});
