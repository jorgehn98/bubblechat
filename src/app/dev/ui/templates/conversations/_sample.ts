import { sample } from "../../_sample";
import { appearances } from "../_sample-b";

export { allConversations, faroConversations } from "../_sample-b";

export const botOptions = ["Faro", "Mostrador", "Encargos", "Recepción", "Citas", "Recambios", "Flotas"].map((name) => ({
  value: name.toLowerCase(),
  label: name,
}));

export const appearanceOptions = appearances.map((a) => ({ value: a.id, label: a.name }));

export const range = { from: "2026-11-09", to: "2026-12-08" };

export const clientName = sample.client.name;
