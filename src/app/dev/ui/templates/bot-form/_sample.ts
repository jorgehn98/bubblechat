import { sample } from "../../_sample";
import { otherClients } from "../_sample-b";

/** Fictional clients an admin can create a bot for. */
export const clients = [
  { id: "cli_lumbre", name: sample.client.name },
  { id: "cli_ribera", name: otherClients.ribera.name },
  { id: "cli_sol", name: otherClients.sol.name },
  { id: "cli_orbe", name: otherClients.orbe.name },
];

/** The curated suggestions (the server accepts any valid slug). */
export const models = [
  { id: "deepseek/deepseek-v4.1-flash-1017", label: "deepseek/deepseek-v4.1-flash-1017" },
  { id: "qwen/qwen4-35b-a3b", label: "qwen/qwen4-35b-a3b" },
  { id: "meta/muse-ember-1.1:free", label: "meta/muse-ember-1.1:free" },
];

/** What the admin typed before the server answered with the errors. */
export const attempt = {
  name: "",
  clientId: "cli_ribera",
  systemPrompt: "",
  model: models[1]!.id,
  fallbackModels: [models[0]!.id, models[1]!.id],
  zdr: true,
};
