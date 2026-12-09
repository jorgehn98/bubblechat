"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { deleteHttpTool, getHttpTool, testHttpTool, upsertHttpTool, type HttpToolInput } from "@/cores/tools";
import { NotFoundError, type AdminScope } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";

import { requireAdmin } from "../../../_auth/access";
import type { ToolEditorValues } from "./_editor";
import { describeToolRefusal, echoOf, readToolForm, testViewOf, valuesOf, type PostedTool, type ToolTestView } from "./_form";

export type ToolFormState = {
  /** By the editor's field names (`name`, `headers.0.value`, `context.1.key`…). */
  errors?: Partial<Record<string, string>>;
  /** The JSON Pointer of the schema's refusal, shown beside its text. */
  schemaPath?: string;
  notice?: { tone: "success" | "danger"; text: string };
  /** The whole editor as it is rebuilt from after a save or a refusal. Never a secret's value. */
  values?: ToolEditorValues;
};

export type ToolTestState = {
  result?: ToolTestView;
  /** The input could not be sent: not a JSON object. */
  inputError?: string;
};

/** The state of a refused save; any other error is rethrown. */
function refused(m: Messages, error: unknown, posted: PostedTool): ToolFormState {
  const refusal = describeToolRefusal(m, error, posted);
  if (refusal === null) throw error;
  const marked = Object.keys(refusal.errors).length > 0;
  return {
    errors: refusal.errors,
    schemaPath: refusal.schemaPath,
    notice: { tone: "danger", text: marked ? m.tools.editor.saveError : (refusal.form ?? m.errors.generic) },
    values: echoOf(posted, refusal.reentry),
  };
}

/** Saves a tool of a bot (`toolId` absent creates it). A core NotFoundError is a 404, like the page's. */
async function save(scope: AdminScope, botId: string, toolId: string | undefined, posted: PostedTool): Promise<{ id: string } | ToolFormState> {
  const input: HttpToolInput = toolId === undefined ? posted.input : { ...posted.input, id: toolId };
  try {
    return await upsertHttpTool(scope, botId, input);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    return refused(dictionary(await getLocale()), error, posted);
  }
}

/** Creates a webhook of the bot and goes to its editor, where it can be tested. Admin only. */
export async function createToolAction(botId: unknown, _previous: ToolFormState, formData: FormData): Promise<ToolFormState> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  const saved = await save(scope, bot, undefined, readToolForm(formData));
  if (!("id" in saved)) return saved;
  redirect(`/bots/${encodeURIComponent(bot)}/tools/${saved.id}?created=1`);
}

/** Saves a webhook. `botId` and `toolId` are bound by the page and are only ids: the core answers a tool of another bot as an unknown one. */
export async function saveToolAction(botId: unknown, toolId: unknown, _previous: ToolFormState, formData: FormData): Promise<ToolFormState> {
  const { scope } = await requireAdmin();
  const saved = await save(scope, String(botId), String(toolId), readToolForm(formData));
  if (!("id" in saved)) return saved;
  refresh();
  const m = dictionary(await getLocale());
  return { notice: { tone: "success", text: m.tools.editor.saved }, values: valuesOf(await getHttpTool(scope, saved.id)) };
}

/** The stored tool, only when it is of this bot: any other is as missing as one that does not exist. */
async function ownTool(scope: AdminScope, botId: string, toolId: string) {
  try {
    const tool = await getHttpTool(scope, toolId);
    if (tool.botId === botId) return tool;
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  notFound();
}

/** Deletes a webhook for good and goes back to the Agente tab. Admin only. */
export async function deleteToolAction(botId: unknown, toolId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  const bot = String(botId);
  const tool = await ownTool(scope, bot, String(toolId));
  try {
    await deleteHttpTool(scope, tool.id);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  redirect(`/bots/${encodeURIComponent(bot)}?tab=agent`);
}

/**
 * Calls the saved webhook for real with the posted input (admin only) and tells what came back. It tests
 * what is saved, not what is typed in the editor, and the editor says so.
 */
export async function testToolAction(botId: unknown, toolId: unknown, _previous: ToolTestState, formData: FormData): Promise<ToolTestState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  const m = dictionary(locale);
  const tool = await ownTool(scope, String(botId), String(toolId));
  const posted = formData.get("input");
  let input: unknown;
  try {
    input = JSON.parse(typeof posted === "string" ? posted : "");
  } catch {
    return { inputError: m.tools.editor.test.inputInvalid };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { inputError: m.tools.editor.test.inputInvalid };
  try {
    return { result: testViewOf(m, locale, await testHttpTool(scope, tool.id, input)) };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
}
