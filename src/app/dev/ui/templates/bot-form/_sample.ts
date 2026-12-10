import { sample } from "../../_sample";
import { otherClients } from "../_sample-b";

/** Fictional clients an admin can create a bot for. */
export const clients = [
  { id: "cli_alameda", name: sample.client.name },
  { id: "cli_ribera", name: otherClients.ribera.name },
  { id: "cli_sol", name: otherClients.sol.name },
  { id: "cli_orbe", name: otherClients.orbe.name },
];

/** The gallery links nowhere real: the panel passes the models core's own URL. */
export const MODELS_URL = "https://example.com/models";

/** What the admin typed before the server answered with the errors. */
export const attempt = {
  name: "",
  clientId: "cli_ribera",
  systemPrompt: "",
  model: "qwen/qwen4-35b-a3b",
  fallbackModels: ["deepseek/deepseek-v4.1-flash-1017", "qwen/qwen4-35b-a3b"],
  zdr: true,
};
