import { defaultTexts, statusMessages } from "@/cores/appearances";
import { botStatus } from "@/cores/bots";
import { clientStatus } from "@/cores/clients";
import { checkBudget } from "@/cores/models";

/**
 * What the widget sees of an appearance's availability. It mirrors `PublicStatus` of
 * widget/src/api/types.ts, which a core may not import: tests/unit/public-config-contract.test.ts
 * fails when the two drift apart.
 */
export interface PublicStatus {
  state: "active" | "paused" | "unavailable" | "limit_reached";
  /** Localized for the visitor; never the internal reason. */
  message?: string;
}

/** The unavailable text of an appearance that does not exist, in the default language closest to the requested one. */
function unknownAppearanceMessage(requested: string): string {
  const texts = defaultTexts();
  const wanted = requested.trim().toLowerCase().replaceAll("_", "-");
  const language = (["es", "en"] as const).find((code) => code === wanted || code === wanted.split("-")[0]) ?? "es";
  return texts[language].statusUnavailable;
}

/**
 * The public status of an appearance, computed on read in this order, the first that applies wins:
 * unknown appearance, client not active (archived or missing), bot missing or paused, spend cap
 * reached (or, if the client's OpenRouter account is not ready, unavailable), otherwise active. The
 * reason behind `unavailable` is never revealed: an archived client, a missing one and an unknown
 * appearance all get the same answer.
 */
export async function publicStatus(input: { appearanceId: string; language: string }): Promise<PublicStatus> {
  const found = await statusMessages(input.appearanceId, input.language);
  if (found === null) return { state: "unavailable", message: unknownAppearanceMessage(input.language) };
  const { botId, clientId, messages } = found;
  if ((await clientStatus(clientId)) !== "active") return { state: "unavailable", message: messages.unavailable };
  const bot = await botStatus(botId);
  if (bot === null) return { state: "unavailable", message: messages.unavailable };
  if (bot.status === "paused") return { state: "paused", message: messages.paused };
  const budget = await checkBudget({ clientId, botId });
  // A client account that is not ready is not the visitor's business and not a limit: the bot just is
  // not there (PUB-D2).
  if (!budget.allowed) return budget.reason === "account" ? { state: "unavailable", message: messages.unavailable } : { state: "limit_reached", message: messages.limit_reached };
  return { state: "active" };
}
