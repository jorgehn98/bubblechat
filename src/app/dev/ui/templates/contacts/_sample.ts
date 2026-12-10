// Sample contacts shared by the contacts, contact and lead-form gallery pages.
// Fictional people only: "(muestra)" names and @example.com emails. Dates
// and counts arrive preformatted per language, as the platform i18n will
// deliver them; what the visitor typed stays as typed.
import type { LeadDelivery } from "@/ui/templates/leads/delivery";
import type { LeadField } from "@/ui/templates/leads/LeadFormTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";
import { appearances } from "../_sample-b";

type ByLang = Record<Lang, string>;

/** A second bot of the client, so the client view shows the bot filter. */
export const otherBot = "Brújula (muestra)";

type Lead = {
  id: string;
  date: ByLang;
  dateTime: string;
  bot: string;
  appearance: 0 | 1 | 2;
  email: string;
  name?: string;
  phone?: string;
  delivery: LeadDelivery;
  deliveryError?: string;
};

const leads: Lead[] = [
  { id: "l-1051", date: { es: "hoy 10:51", en: "today 10:51" }, dateTime: "2026-12-08T10:51", bot: sample.bot, appearance: 0, email: "ana.garcia@example.com", name: "Ana García (muestra)", phone: "+34 600 000 101", delivery: "delivered" },
  { id: "l-0920", date: { es: "hoy 09:20", en: "today 09:20" }, dateTime: "2026-12-08T09:20", bot: sample.bot, appearance: 1, email: "jordi.puig@example.com", name: "Jordi Puig (muestra)", delivery: "pending" },
  { id: "l-1812", date: { es: "ayer 18:12", en: "yesterday 18:12" }, dateTime: "2026-12-07T18:12", bot: sample.bot, appearance: 0, email: "compras.norte@example.com", name: "Sergio Ortega (muestra)", phone: "+34 600 000 103", delivery: "failed", deliveryError: "http_502" },
  { id: "l-1105", date: { es: "ayer 11:05", en: "yesterday 11:05" }, dateTime: "2026-12-07T11:05", bot: otherBot, appearance: 2, email: "luis.romero@example.com", name: "Luis Romero (muestra)", phone: "+34 600 000 104", delivery: "delivered" },
  { id: "l-0617", date: { es: "6 dic", en: "6 Dec" }, dateTime: "2026-12-06T17:40", bot: sample.bot, appearance: 0, email: "marta.vidal@example.com", phone: "+34 600 000 105", delivery: "delivered" },
  { id: "l-0512", date: { es: "5 dic", en: "5 Dec" }, dateTime: "2026-12-05T12:02", bot: otherBot, appearance: 1, email: "pedro.sanz@example.com", name: "Pedro Sanz (muestra)", phone: "+34 600 000 106", delivery: "none" },
];

/** Rows as the core will hand them: Faro's only (admin, from the bot) or every bot of the client. */
export function leadRows(lang: Lang, scope: "admin" | "client", href: string) {
  return leads
    .filter((l) => scope === "client" || l.bot === sample.bot)
    .map((l) => ({
      id: l.id,
      href,
      date: l.date[lang],
      dateTime: l.dateTime,
      bot: l.bot,
      appearance: { name: appearances[l.appearance].name, coat: appearances[l.appearance].coat },
      email: l.email,
      fields: { name: l.name, phone: l.phone },
      delivery: l.delivery,
      deliveryError: l.deliveryError,
    }));
}

export const appearanceOptions = appearances.map((a) => ({ value: a.id, label: a.name }));
export const botOptions = [sample.bot, otherBot].map((b) => ({ value: b, label: b }));
export const range = { from: "2026-11-09", to: "2026-12-08" };

/** The one shown on the contact page: the failed delivery from yesterday. */
export const contact = {
  email: "compras.norte@example.com",
  captured: { es: "ayer 18:12", en: "yesterday 18:12" },
  appearance: { name: appearances[0].name, coat: appearances[0].coat },
  values: {
    name: "Sergio Ortega (muestra)",
    phone: "+34 600 000 103",
    company: "Reparto Norte (muestra)",
    postcode: undefined,
    message:
      "Necesito presupuesto para 40 baterías BAT-36V-10AH y 12 kits EBIKE-KIT-250 para una flota de reparto.\n¿Qué plazo de entrega tenéis?",
  } as Record<string, string | undefined>,
  deleteOn: { es: "7 de diciembre de 2028", en: "7 December 2028" },
};

/** Faro's form as stored: email first, then the defined fields. */
export const formFields: LeadField[] = [
  { key: "email", labels: { es: "Email", en: "Email" }, type: "email", required: true },
  { key: "name", labels: { es: "Nombre", en: "Name" }, type: "text", required: true },
  { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
  { key: "company", labels: { es: "Empresa", en: "Company" }, type: "text", required: false },
  { key: "postcode", labels: { es: "Código postal", en: "Postcode" }, type: "text", required: false },
  { key: "message", labels: { es: "Mensaje", en: "Message" }, type: "textarea", required: false },
];

export const webhookUrl = "https://crm.ciclosalameda.example/api/leads";