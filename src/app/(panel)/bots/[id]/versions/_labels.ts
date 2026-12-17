import { userNames } from "@/cores/access";
import type { AgentSettings, AgentVersionOrigin } from "@/cores/bots";
import { safeErrorCode } from "@/platform/db";
import { isUuid, type Scope } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";

export type AgentFieldKey = keyof AgentSettings;

/** The 15 fields of AgentSettings in the fixed order the core uses for versions. */
export const AGENT_FIELDS: readonly AgentFieldKey[] = [
  "systemPrompt",
  "model",
  "fallbackModels",
  "zdr",
  "reasoningEffort",
  "maxOutputTokens",
  "turnTimeoutSeconds",
  "toolTimeoutSeconds",
  "maxSteps",
  "maxToolCalls",
  "historyMessages",
  "mcpConcurrentCalls",
  "provider",
  "providerOnly",
  "imageHosts",
];

export function fieldLabel(m: Messages, field: AgentFieldKey): string {
  switch (field) {
    case "systemPrompt":
      return m.bots.fields.prompt.label;
    case "model":
      return m.bots.fields.model.label;
    case "fallbackModels":
      return m.bots.fields.fallback.label;
    case "zdr":
      return m.bots.fields.zdr.label;
    case "reasoningEffort":
      return m.bots.agent.reasoning.label;
    case "maxOutputTokens":
      return m.bots.agent.limits.maxOutputTokens.label;
    case "turnTimeoutSeconds":
      return m.bots.agent.limits.turnTimeoutSeconds.label;
    case "toolTimeoutSeconds":
      return m.bots.agent.limits.toolTimeoutSeconds.label;
    case "maxSteps":
      return m.bots.agent.limits.maxSteps.label;
    case "maxToolCalls":
      return m.bots.agent.limits.maxToolCalls.label;
    case "historyMessages":
      return m.bots.agent.limits.historyMessages.label;
    case "mcpConcurrentCalls":
      return m.bots.agent.limits.mcpConcurrentCalls.label;
    case "provider":
      return m.bots.agent.provider.label;
    case "providerOnly":
      return m.bots.agent.provider.mode.label;
    case "imageHosts":
      return m.bots.agent.imageHosts.label;
  }
}

export const originLabel = (m: Messages, origin: AgentVersionOrigin): string => m.bots.versions.origins[origin];

export function formatValue(m: Messages, field: AgentFieldKey, value: AgentSettings[AgentFieldKey]): string {
  if (value === null) return m.bots.versions.detail.notSet;
  if (Array.isArray(value)) return value.length === 0 ? m.bots.versions.detail.none : value.join(", ");
  if (typeof value === "boolean") {
    if (field === "providerOnly") return value ? m.bots.agent.provider.mode.only : m.bots.agent.provider.mode.prefer;
    return value ? m.bots.versions.detail.yes : m.bots.versions.detail.no;
  }
  if (field === "reasoningEffort") {
    const options = m.bots.agent.reasoning.options as Record<string, string>;
    return options[value] ?? String(value);
  }
  return String(value);
}

/** Provider and its mode shown together as one value (BOT-D16). */
export function formatProvider(m: Messages, provider: string | null, providerOnly: boolean): string {
  if (provider === null) return m.bots.versions.detail.notSet;
  return `${provider} · ${providerOnly ? m.bots.agent.provider.mode.only : m.bots.agent.provider.mode.prefer}`;
}

export function actorLabel(
  actor: { type: "admin" | "system"; id: string },
  names: ReadonlyMap<string, string> | null,
  m: Messages,
): string {
  if (actor.type === "system") return m.bots.versions.systemActor;
  if (names === null) return actor.id;
  return names.get(actor.id) ?? m.bots.versions.deletedActor;
}

/** Shows user names when access can resolve them; a failed read falls back to the id, as the activity log does. */
export async function actorNames(
  scope: Scope,
  actors: readonly { type: "admin" | "system"; id: string }[],
): Promise<Map<string, string> | null> {
  const ids = [...new Set(actors.filter((actor) => actor.type !== "system").map((actor) => actor.id))].filter(isUuid);
  if (ids.length === 0) return new Map();
  try {
    return new Map((await userNames(scope, ids)).map((user) => [user.id, user.name]));
  } catch (error) {
    console.error(`Reading version author names failed: ${safeErrorCode(error)}`);
    return null;
  }
}

export const timeFormat = (locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
