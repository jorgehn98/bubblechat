import type { AdminBotRow } from "@/ui/templates/bots/BotsListTemplate";

import { sample } from "../../_sample";
import { appearances, otherClients } from "../_sample-b";

const alameda = { name: sample.client.name, coat: sample.client.coat };

type SampleBot = Omit<AdminBotRow, "href" | "conversations30d"> & { conversations30d: number };

/** Every bot of the instance; a client user sees only the Ciclos Alameda ones. */
export const bots: SampleBot[] = [
  {
    id: "faro",
    name: sample.bot,
    client: alameda,
    status: "active",
    model: "anthropic/claude-haiku-5-5",
    appearances: appearances.map((a) => ({ id: a.id, name: a.name, coat: a.coat })),
    conversations30d: 53,
  },
  {
    id: "mostrador",
    name: "Mostrador",
    client: otherClients.ribera,
    status: "active",
    model: "openai/gpt-5.5-mini",
    cap: "near",
    appearances: [{ id: "Panadería Ribera", name: "Panadería Ribera", coat: otherClients.ribera.coat }],
    conversations30d: 31,
  },
  {
    id: "encargos",
    name: "Encargos",
    client: otherClients.ribera,
    status: "paused",
    model: "openai/gpt-5.5-mini",
    appearances: [{ id: "Encargos Ribera", name: "Encargos Ribera", coat: otherClients.ribera.coat }],
    conversations30d: 7,
  },
  {
    id: "recepcion",
    name: "Recepción",
    client: otherClients.sol,
    status: "active",
    model: "google/gemini-3-flash",
    appearances: [
      { id: "Clínica Dental Sol", name: "Clínica Dental Sol", coat: otherClients.sol.coat },
      { id: "Sol Ortodoncia", name: "Sol Ortodoncia", coat: "#115e59" },
    ],
    conversations30d: 22,
  },
  {
    id: "citas",
    name: "Citas",
    client: otherClients.orbe,
    status: "active",
    model: "anthropic/claude-haiku-5-5",
    cap: "reached",
    appearances: [
      { id: "Talleres Orbe", name: "Talleres Orbe", coat: otherClients.orbe.coat },
      { id: "Orbe Motos", name: "Orbe Motos", coat: "#1e1b4b" },
      { id: "Orbe Flotas", name: "Orbe Flotas", coat: "#e0e7ff" },
      { id: "Orbe Recambios", name: "Orbe Recambios", coat: "#6366f1" },
    ],
    conversations30d: 4,
  },
  {
    id: "recambios",
    name: "Recambios",
    client: otherClients.orbe,
    status: "active",
    model: "mistralai/mistral-medium-4",
    appearances: [],
    conversations30d: 0,
  },
];
