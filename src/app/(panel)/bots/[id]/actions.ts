"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setAdminStatus, updateAgentConfig } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../_auth/access";
import { describeError } from "../../_errors";

export type AgentFormValues = { systemPrompt: string; model: string; fallbackModels: string[]; zdr: boolean };
export type BotAgentIntent = "save" | "pause" | "resume";

export type BotAgentState = {
  /** Which command this result is of: only a save resets the Agente form the screen has to show again. */
  intent?: BotAgentIntent;
  notice?: { tone: "success" | "danger"; text: string };
  /** After a failed save: what was typed, and where to fix it. */
  values?: AgentFormValues;
  errors?: Partial<Record<"systemPrompt" | "model" | "fallbackModels", string>>;
  formError?: string;
};

const FIELDS = ["systemPrompt", "model", "fallbackModels"] as const;

/**
 * Every command of the Agente tab: save (the agent's own fields), pause and resume. `botId` is
 * bound by the page and only an id: the core answers an unknown or malformed one with NotFoundError.
 */
export async function botAgentAction(botId: unknown, _previous: BotAgentState, formData: FormData): Promise<BotAgentState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const id = String(botId);
  const requested = formData.get("intent");
  const intent = requested === "save" || requested === "pause" || requested === "resume" ? requested : null;
  if (intent === null) return {};
  const values: AgentFormValues = {
    systemPrompt: String(formData.get("systemPrompt") ?? ""),
    model: String(formData.get("model") ?? ""),
    fallbackModels: formData.getAll("fallbackModels").map(String),
    // The switch posts "on" only while it is on.
    zdr: formData.get("zdr") === "on",
  };

  let notice: string;
  try {
    switch (intent) {
      case "save":
        await updateAgentConfig(scope, id, values);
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
    if (intent !== "save") return { intent, notice: { tone: "danger", text: described.form ?? m.errors.generic } };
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
  return { intent, notice: { tone: "success", text: notice } };
}
