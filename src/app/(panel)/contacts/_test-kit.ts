// Shared by the integration tests of the contacts screens: two clients with a bot, a form and a lead each.
import { randomUUID } from "node:crypto";

import type { ScopeResult } from "@/cores/access";
import { createAppearance } from "@/cores/appearances";
import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { openSession } from "@/cores/conversations";
import { captureLead, defineForm, listLeads } from "@/cores/leads";
import type { Scope } from "@/platform/domain";

export const admin: Scope = { kind: "admin", userId: randomUUID() };
export const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });
/** What `getScope` answers for a signed-in caller. */
export const signedIn = (scope: Scope): ScopeResult => ({ status: "ok", scope, account: { name: "Test", email: "test@example.test" } });

const tag = () => randomUUID().slice(0, 8);

/** A bot with an appearance, of a new client or of the one given; its contact form is the default one (email only, off). */
export async function seedBot(ownerId?: string) {
  const clientId = ownerId ?? (await createClient(admin, { name: `Client ${tag()}` })).id;
  const botId = (await createBot(admin, { clientId, name: `Bot ${tag()}`, systemPrompt: "p", model: "openai/gpt-5.5" })).id;
  const appearanceId = (await createAppearance(admin, botId, { name: `Brand ${tag()}`, domains: ["acme.example"], accent: "#5b5bd6", theme: "auto", position: "right" })).id;
  return { clientId, botId, appearanceId, client: asClient(clientId) };
}

/** A client with a bot, an appearance, an enabled form (email, name, phone) and one lead. */
export async function seedClient(email: string) {
  const seeded = await seedBot();
  const { botId, appearanceId } = seeded;
  await defineForm(admin, botId, {
    enabled: true,
    fields: [
      { key: "email", labels: { es: "Correo electrónico", en: "Email" }, type: "email", required: true },
      { key: "name", labels: { es: "Nombre", en: "Name" }, type: "text", required: false },
      { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
    ],
  });
  const { conversationId } = await openSession({ clientId: seeded.clientId, botId, appearanceId, language: "es" });
  await captureLead({ botId, conversationId, appearanceId, language: "es", fields: { email, name: "Ana", phone: "+34 600 111 222" } });
  const [lead] = (await listLeads(admin, { botId, limit: 1 })).items;
  if (!lead) throw new Error("no lead");
  return { ...seeded, conversationId, leadId: lead.id };
}
