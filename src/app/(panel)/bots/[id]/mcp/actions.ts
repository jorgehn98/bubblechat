"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import {
  deleteMcpServer,
  getMcpServer,
  refreshMcpServer,
  setMcpToolOptions,
  testMcpTool,
  upsertMcpServer,
  type McpServerConfig,
} from "@/cores/tools";
import { NotFoundError, type AdminScope } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";

import { requireAdmin } from "../../../_auth/access";
import type { McpTestView, RefreshView, ServerEditorValues } from "./_editor";
import {
  describeOptionsRefusal,
  describeServerRefusal,
  echoOf,
  readOptionsForm,
  readServerForm,
  refreshViewOf,
  testViewOf,
  valuesOf,
  type PostedServer,
} from "./_form";

export type ServerFormState = {
  /** By the form's field names (`prefix`, `url`, `headers.0.value`…). */
  errors?: Partial<Record<string, string>>;
  notice?: { tone: "success" | "danger"; text: string };
  /** The whole form as it is rebuilt from after a save or a refusal. Never a secret's value. */
  values?: ServerEditorValues;
};

export type RefreshState = { result?: RefreshView };

/**
 * What a tool row's save answered: which tool it was about, and either "saved" or what refused it. `fingerprint` is the
 * text of the tool as the cache holds it after the attempt: a row shows the answer only while it shows that same text.
 */
export type ToolOptionsState = { remoteName?: string; fingerprint?: string; saved?: true; errors?: string[] };

export type McpTestState = {
  result?: McpTestView;
  /** The input could not be sent: not a JSON object. */
  inputError?: string;
  /** The tool is not in the server's list any more. */
  toolError?: string;
};

/** The state of a refused save; any other error is rethrown. */
function refused(m: Messages, error: unknown, posted: PostedServer): ServerFormState {
  const refusal = describeServerRefusal(m, error);
  if (refusal === null) throw error;
  const marked = Object.keys(refusal.errors).length > 0;
  return {
    errors: refusal.errors,
    notice: { tone: "danger", text: marked ? m.tools.mcp.editor.saveError : (refusal.form ?? m.errors.generic) },
    values: echoOf(posted, refusal.reentry),
  };
}

/** Saves a server of a bot (`serverId` absent creates it). A core NotFoundError (another bot's server included) is a 404. */
async function save(scope: AdminScope, botId: string, serverId: string | undefined, posted: PostedServer): Promise<{ id: string } | ServerFormState> {
  try {
    return await upsertMcpServer(scope, botId, serverId === undefined ? posted.input : { ...posted.input, id: serverId });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    return refused(dictionary(await getLocale()), error, posted);
  }
}

/** Creates an MCP server of the bot and goes to its screen, where it can be listed. Admin only. */
export async function createServerAction(botId: unknown, _previous: ServerFormState, formData: FormData): Promise<ServerFormState> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  const saved = await save(scope, bot, undefined, readServerForm(formData));
  if (!("id" in saved)) return saved;
  redirect(`/bots/${encodeURIComponent(bot)}/mcp/${saved.id}?created=1`);
}

/** Saves a server. `botId` and `serverId` are bound by the page and are only ids: the core answers a server of another bot as an unknown one. */
export async function saveServerAction(botId: unknown, serverId: unknown, _previous: ServerFormState, formData: FormData): Promise<ServerFormState> {
  const { scope } = await requireAdmin();
  const before = await ownServer(scope, String(botId), String(serverId));
  const saved = await save(scope, before.botId, before.id, readServerForm(formData));
  if (!("id" in saved)) return saved;
  refresh();
  const t = dictionary(await getLocale()).tools.mcp.editor;
  const stored = await getMcpServer(scope, saved.id);
  // A different URL empties the list (TOL-D15): the admin is told it happened, not only that it may.
  const emptied = before.tools.length > 0 && stored.tools.length === 0;
  return { notice: { tone: "success", text: emptied ? t.savedEmptied : t.saved }, values: valuesOf(stored) };
}

/** The stored server, only when it is of this bot: any other is as missing as one that does not exist. */
async function ownServer(scope: AdminScope, botId: string, serverId: string): Promise<McpServerConfig> {
  try {
    const server = await getMcpServer(scope, serverId);
    if (server.botId === botId) return server;
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  notFound();
}

/** Deletes a server for good and goes back to the Agente tab. Admin only. */
export async function deleteServerAction(botId: unknown, serverId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  const server = await ownServer(scope, bot, String(serverId));
  try {
    await deleteMcpServer(scope, server.id);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  redirect(`/bots/${encodeURIComponent(bot)}?tab=agent`);
}

/**
 * Connects to the saved server and lists its tools (admin only), and tells what changed. The page is re-read after
 * it, so what the admin approves next is the cache as it is now, never a stale view.
 */
export async function refreshServerAction(botId: unknown, serverId: unknown, _previous: RefreshState, _formData: FormData): Promise<RefreshState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const server = await ownServer(scope, String(botId), String(serverId));
  try {
    const result = refreshViewOf(m, await refreshMcpServer(scope, server.id));
    refresh();
    return { result };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
}

/**
 * Saves what the admin allows of one tool (admin only). The row posts the fingerprint of the text it shows: if the
 * cache changed since, the core refuses to turn it on (`stale`) and the page is re-read to show the new text.
 */
export async function toolOptionsAction(botId: unknown, serverId: unknown, _previous: ToolOptionsState, formData: FormData): Promise<ToolOptionsState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const server = await ownServer(scope, String(botId), String(serverId));
  const { remoteName, options } = readOptionsForm(formData);
  const answer = async (rest: Omit<ToolOptionsState, "remoteName" | "fingerprint">): Promise<ToolOptionsState> => {
    // The cache may be what changed: the page is shown as it is now, whatever the answer, and the answer says which text it is about.
    refresh();
    const current = (await getMcpServer(scope, server.id)).tools.find((tool) => tool.remoteName === remoteName);
    return { remoteName, fingerprint: current?.fingerprint, ...rest };
  };
  let errors: string[] | undefined;
  try {
    await setMcpToolOptions(scope, server.id, remoteName, options);
  } catch (error) {
    if (error instanceof NotFoundError) errors = [m.tools.mcp.editor.tools.errors.gone];
    else errors = describeOptionsRefusal(m, error) ?? undefined;
    if (errors === undefined) throw error;
  }
  return answer(errors === undefined ? { saved: true } : { errors });
}

/**
 * Calls a tool of the saved server for real with the posted input (admin only) and tells what came back. It tests
 * what is cached and saved, and the screen says so.
 */
export async function testToolAction(botId: unknown, serverId: unknown, _previous: McpTestState, formData: FormData): Promise<McpTestState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  const m = dictionary(locale);
  const server = await ownServer(scope, String(botId), String(serverId));
  const posted = formData.get("input");
  let input: unknown;
  try {
    input = JSON.parse(typeof posted === "string" ? posted : "");
  } catch {
    return { inputError: m.tools.mcp.editor.test.inputInvalid };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { inputError: m.tools.mcp.editor.test.inputInvalid };
  const tool = formData.get("tool");
  try {
    return { result: testViewOf(m, locale, await testMcpTool(scope, server.id, typeof tool === "string" ? tool : "", input)) };
  } catch (error) {
    if (error instanceof NotFoundError) return { toolError: m.tools.mcp.editor.test.toolGone };
    throw error;
  }
}
