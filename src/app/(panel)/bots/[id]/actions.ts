"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, setAdminStatus, updateAgentConfig } from "@/cores/bots";
import { setBotSpendCap } from "@/cores/models";
import type { Scope } from "@/platform/domain";
import { dictionary, type Messages } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";
import { LIMIT_FIELDS, readAgentForm, type AgentFormValues } from "./_agent-form";

export type BotAgentIntent = "save" | "pause" | "resume" | "cap-save" | "cap-remove";

export type BotAgentState = {
  /** Which command this result is of: only a save resets the Agente form the screen has to show again. */
  intent?: BotAgentIntent;
  notice?: { tone: "success" | "danger"; text: string };
  /** After a failed save: what was typed (also through a pause or resume that follows it), and where to fix it. */
  values?: AgentFormValues;
  errors?: Partial<Record<"systemPrompt" | "model" | "fallbackModels" | "provider" | "imageHosts" | "reasoningEffort" | (typeof LIMIT_FIELDS)[number], string>>;
  formError?: string;
  /** The Ajustes tab's spend card: what it needs after a cap-save or cap-remove. */
  spend?: { notice?: { tone: "success" | "danger"; text: string }; value?: string; error?: string; formError?: string };
};

const FIELDS = ["systemPrompt", "model", "fallbackModels", "provider", "imageHosts", "reasoningEffort", ...LIMIT_FIELDS] as const;

/** "1,000" or "1.000": a thousand for some and one for others. A decimal starting with zero, or a fourth decimal, is clear. */
const LOOKS_LIKE_THOUSANDS = /^[1-9]\d{0,2}[.,]\d{3}$/;

/**
 * The cap of the Ajustes tab: the amount comes as typed ("12,5" is 12.5) and goes to the core as text. The
 * client of the bot is read from the bot, never from the form.
 */
async function spendAction(scope: Scope, m: Messages, botId: string, intent: "cap-save" | "cap-remove", formData: FormData): Promise<BotAgentState> {
  const bot = await getBot(scope, botId);
  if (bot === null) return { intent, spend: { notice: { tone: "danger", text: m.errors.notFound } } };
  const typed = String(formData.get("monthlyUsd") ?? "");
  if (intent === "cap-save" && LOOKS_LIKE_THOUSANDS.test(typed.trim())) return { intent, spend: { value: typed, error: m.errors.fields.monthlyUsd.thousands } };
  try {
    await setBotSpendCap(scope, { clientId: bot.clientId, botId: bot.id, monthlyUsd: intent === "cap-remove" ? null : typed.trim().replace(",", ".") });
  } catch (error) {
    const described = describeError(m, error, ["monthlyUsd"]);
    if (described === null) throw error;
    return { intent, spend: { value: typed, error: described.fields.monthlyUsd, formError: described.form } };
  }
  refresh();
  const s = m.bots.settings;
  return { intent, spend: { notice: { tone: "success", text: intent === "cap-save" ? s.saved : s.removed } } };
}

/**
 * Every command of the Agente and Ajustes tabs: save (the agent's own fields), pause, resume and the
 * spend cap's two. `botId` is bound by the page and only an id: the core answers an unknown or
 * malformed one with NotFoundError.
 */
export async function botAgentAction(botId: unknown, previous: BotAgentState, formData: FormData): Promise<BotAgentState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const id = String(botId);
  const requested = formData.get("intent");
  if (requested === "cap-save" || requested === "cap-remove") return spendAction(scope, m, id, requested, formData);
  const intent = requested === "save" || requested === "pause" || requested === "resume" ? requested : null;
  if (intent === null) return {};
  const { values, patch } = readAgentForm(formData);

  let notice: string;
  try {
    switch (intent) {
      case "save":
        await updateAgentConfig(scope, id, patch);
        notice = m.bots.agent.saved;
        break;
      case "pause":
        await setAdminStatus(scope, id, "paused");
        notice = m.bots.agent.paused;
        break;
      case "resume":
        await setAdminStatus(scope, id, "active");
        notice = m.bots.agent.resumed;
        break;
    }
  } catch (error) {
    const described = describeError(m, error, FIELDS);
    if (described === null) throw error;
    if (intent !== "save") return { intent, notice: { tone: "danger", text: described.form ?? m.errors.generic }, values: previous.values };
    const hasFieldErrors = Object.keys(described.fields).length > 0;
    return {
      intent,
      values,
      errors: described.fields,
      formError: described.form ?? (hasFieldErrors ? m.bots.agent.formError : undefined),
    };
  }
  // Re-renders the page (status, values) in this same response.
  refresh();
  // Pausing or resuming saves nothing of the form: what a refused save left typed in it goes on.
  return { intent, notice: { tone: "success", text: notice }, ...(intent !== "save" && { values: previous.values }) };
}
