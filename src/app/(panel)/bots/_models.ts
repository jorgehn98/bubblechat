import { suggestedModels } from "@/cores/models";

/**
 * The model select's options: the suggested models, plus any the bot already uses that are not
 * among them, so a saved value never disappears from the select (the server accepts any valid id).
 */
export function modelOptions(used: readonly string[] = []): Array<{ id: string; label: string }> {
  const ids = [...suggestedModels, ...used.filter((id) => !suggestedModels.some((s) => s === id))];
  return [...new Set<string>(ids)].map((id) => ({ id, label: id }));
}
