import { randomUUID } from "node:crypto";

import { createBot } from "@/cores/bots";
import { applyImport, previewImport } from "@/cores/catalogue";
import { createClient } from "@/cores/clients";
import type { Scope } from "@/platform/domain";

/** A client with one bot, for the integration tests of this screen's actions. */
export async function seedBot(admin: Scope) {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Faro", systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  return { clientId, botId };
}

/** Imports a CSV into the bot's catalogue through the core, and returns the prepared import's id. */
export async function importCsv(scope: Scope, botId: string, csv: string, apply = true): Promise<string> {
  const preview = await previewImport(scope, { botId, file: { name: "catalogo.csv", bytes: new TextEncoder().encode(csv) } });
  if (apply) await applyImport(scope, { botId, importId: preview.importId, options: preview.options, confirmLargeDelete: false });
  return preview.importId;
}
