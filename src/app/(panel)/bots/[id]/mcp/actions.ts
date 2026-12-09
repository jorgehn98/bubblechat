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
import type { McpServerFormState } from "@/ui/templates/tools/McpServerTemplate";
import type { ToolTestState } from "@/ui/templates/tools/ToolTestPanel";

import { requireAdmin } from "../../../_auth/access";
import { countsQuery, describeServerRefusal, echoOf, problemOf, readOptionsForm, readServerForm, removedQuery, testViewOf, valuesOf, type PostedServer } from "./_form";

export type ServerFormState = McpServerFormState;

/**
 * Where a server's screen is, and what its query may carry back, all of it checked again by the page: after a listing
 * `done=listed`, its `counts` and the first `removed` names, or `refresh=<code>` if it failed; after saving a tool
 * `done=saved`, or `problem=<word>` if it was refused.
 */
const screenOf = (botId: string, serverId: string) => `/bots/${encodeURIComponent(botId)}/mcp/${encodeURIComponent(serverId)}`;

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
  redirect(`${screenOf(bot, saved.id)}?created=1`);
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
  redirect(`/bots/${encodeURIComponent(bot)}?tab=agent&deleted=mcp`);
}

/**
 * Connects to the saved server and lists its tools (admin only), then shows the screen again and says how it went: what
 * it found is stored (the list, the protocol, or the error), and the query carries the counts and the names the
 * listing removed, or the code that failed it, which the core does not always store. The page is read again, so what
 * the admin approves next is the cache as it is now, never a stale view.
 */
export async function refreshServerAction(botId: unknown, serverId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  const server = await ownServer(scope, String(botId), String(serverId));
  const screen = screenOf(server.botId, server.id);
  let result: Awaited<ReturnType<typeof refreshMcpServer>>;
  try {
    result = await refreshMcpServer(scope, server.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  refresh();
  if (!result.ok) redirect(`${screen}?refresh=${encodeURIComponent(result.code)}`);
  const total = (await getMcpServer(scope, server.id)).tools.length;
  const counts = countsQuery({ total, added: result.added.length, changed: result.changed.length, removed: result.removed.length });
  redirect(`${screen}?done=listed&${counts}${result.removed.length === 0 ? "" : `&${removedQuery(result.removed)}`}`);
}

/**
 * Saves what the admin allows of one tool (admin only). The form posts the fingerprint of the text it showed: if the
 * cache changed since, the core refuses to turn it on, and the screen is shown again, as it is now, with the reason.
 */
export async function toolOptionsAction(botId: unknown, serverId: unknown, formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  const server = await ownServer(scope, String(botId), String(serverId));
  const { remoteName, options } = readOptionsForm(formData);
  const screen = screenOf(server.botId, server.id);
  try {
    await setMcpToolOptions(scope, server.id, remoteName, options);
  } catch (error) {
    const problem = error instanceof NotFoundError ? "gone" : problemOf(error);
    if (problem === null) throw error;
    refresh();
    redirect(`${screen}?problem=${problem}`);
  }
  refresh();
  redirect(`${screen}?done=saved`);
}

/**
 * Calls a tool of the saved server for real with the posted input (admin only) and tells what came back. It tests
 * what is cached and saved, and the screen says so.
 */
export async function testToolAction(botId: unknown, serverId: unknown, _previous: ToolTestState, formData: FormData): Promise<ToolTestState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  const m = dictionary(locale);
  const server = await ownServer(scope, String(botId), String(serverId));
  const posted = formData.get("input");
  let input: unknown;
  try {
    input = JSON.parse(typeof posted === "string" ? posted : "");
  } catch {
    return { inputError: m.tools.mcp.editor.inputInvalid };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { inputError: m.tools.mcp.editor.inputInvalid };
  const tool = formData.get("remoteName");
  try {
    return { result: testViewOf(m, locale, await testMcpTool(scope, server.id, typeof tool === "string" ? tool : "", input)) };
  } catch (error) {
    if (error instanceof NotFoundError) return { inputError: m.tools.mcp.editor.toolGone };
    throw error;
  }
}
