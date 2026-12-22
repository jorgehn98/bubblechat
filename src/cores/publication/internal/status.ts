import { defaultTexts, statusMessages } from "@/cores/appearances";
import { botStatus } from "@/cores/bots";
import { clientStatus } from "@/cores/clients";
import { checkBudget, reserveTurn, type BudgetDecision, type TurnReservation } from "@/cores/models";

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
export const publicStatus = async (input: { appearanceId: string; language: string }): Promise<PublicStatus> => (await statusWith(input, checkBudget)).status;

/** The status a turn starts with, and, only when it is active, the turn's place in the bot's spend cap: release it once the model call is recorded, or if there is none. */
export type TurnStatus = { status: PublicStatus; reservation?: TurnReservation };

/** `publicStatus` for a visitor's turn: the budget is read fresh and counts the bot's turns that are still running (`models.reserveTurn`). */
export async function admitPublicTurn(input: { appearanceId: string; language: string }): Promise<TurnStatus> {
  const { status, budget } = await statusWith(input, reserveTurn);
  return budget?.allowed ? { status, reservation: budget } : { status };
}

async function statusWith<B extends BudgetDecision>(
  input: { appearanceId: string; language: string },
  budgetOf: (bot: { clientId: string; botId: string }) => Promise<B>,
): Promise<{ status: PublicStatus; budget?: B }> {
  const found = await statusMessages(input.appearanceId, input.language);
  if (found === null) return { status: { state: "unavailable", message: unknownAppearanceMessage(input.language) } };
  const { botId, clientId, messages } = found;
  if ((await clientStatus(clientId)) !== "active") return { status: { state: "unavailable", message: messages.unavailable } };
  const bot = await botStatus(botId);
  if (bot === null) return { status: { state: "unavailable", message: messages.unavailable } };
  if (bot.status === "paused") return { status: { state: "paused", message: messages.paused } };
  const budget = await budgetOf({ clientId, botId });
  // A client account that is not ready is not the visitor's business and not a limit: the bot just is
  // not there (PUB-D2).
  if (!budget.allowed) return { status: budget.reason === "account" ? { state: "unavailable", message: messages.unavailable } : { state: "limit_reached", message: messages.limit_reached } };
  return { status: { state: "active" }, budget };
}
