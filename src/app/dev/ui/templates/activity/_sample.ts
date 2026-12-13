// Sample rows of the activity page. Invented but realistic: the codes are the ones the
// cores record (`<core>.<event>`), subjects are ids as stored, and data is ids and codes
// only, as the log keeps nothing else. Labels and times arrive preformatted per language,
// as the platform i18n will deliver them. Fictional clients only.
import type { ActivitySubject, ChangeRow, EventRow } from "@/ui/templates/activity/ActivityTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";
import { T } from "../_sample-b";

type ByLang = Record<Lang, string>;

const clients = {
  alameda: sample.client.name,
  ribera: "Panadería Ribera (muestra)",
  sol: "Clínica Dental Sol (muestra)",
  orbe: "Talleres Orbe (muestra)",
};

/** The type word by language, and the gallery page that stands for its detail page. */
const types: Record<string, { label: ByLang; page: string }> = {
  bot: { label: { es: "Bot", en: "Bot" }, page: "bot" },
  conversation: { label: { es: "Conversación", en: "Conversation" }, page: "transcript" },
  lead: { label: { es: "Contacto", en: "Contact" }, page: "contact" },
  document: { label: { es: "Documento", en: "Document" }, page: "document" },
  tool: { label: { es: "Herramienta", en: "Tool" }, page: "webhook" },
  mcp_server: { label: { es: "Servidor MCP", en: "MCP server" }, page: "mcp-server" },
  client: { label: { es: "Cliente", en: "Client" }, page: "client" },
  alert: { label: { es: "Alerta", en: "Alert" }, page: "alert" },
};

/** A subject; `linked` false is a record that no longer exists (an erased contact), shown as text. */
const subject = (lang: Lang, type: keyof typeof types, id: string, linked = true): ActivitySubject => ({
  type: types[type]!.label[lang],
  id,
  href: linked ? `${T}/${types[type]!.page}` : undefined,
});

type Event = {
  id: string;
  time: ByLang;
  dateTime: string;
  level: EventRow["level"];
  label: ByLang;
  code: string;
  client?: string;
  subject?: [keyof typeof types, string];
  /** An alert's title and source, read from its core; "gone" once it was deleted or purged. */
  alert?: { title: string; source: string } | "gone";
  data: EventRow["data"];
};

const deletedAlert: ByLang = { es: "Alerta eliminada", en: "Alert deleted" };

const events: Event[] = [
  {
    id: "evt-1",
    time: { es: "hoy 10:42", en: "today 10:42" },
    dateTime: "2026-12-08T10:42",
    level: "error",
    label: { es: "Tope de gasto alcanzado", en: "Spend cap reached" },
    code: "models.spend_cap_reached",
    client: clients.alameda,
    subject: ["bot", "bot_4k9x2m7q"],
    data: [
      { key: "period", value: "2026-12" },
      { key: "scope", value: "month" },
    ],
  },
  {
    id: "evt-alert",
    time: { es: "hoy 09:47", en: "today 09:47" },
    dateTime: "2026-12-08T09:47",
    level: "error",
    label: { es: "Alerta de una automatización", en: "Automation alert" },
    code: "alerts.received",
    client: clients.alameda,
    subject: ["alert", "5c4b3a29-1817-4615-8413-121110090807"],
    alert: { title: 'Node "Read sheet" failed', source: "n8n · Orders" },
    data: [],
  },
  {
    id: "evt-2",
    time: { es: "hoy 08:12", en: "today 08:12" },
    dateTime: "2026-12-08T08:12",
    level: "error",
    label: { es: "Una herramienta falló", en: "A tool call failed" },
    code: "tools.call_failed",
    client: clients.ribera,
    subject: ["tool", "tol_8f2c1a"],
    data: [
      { key: "code", value: "http_502" },
      { key: "conversation_id", value: "cnv_3q7d0w" },
    ],
  },
  {
    id: "evt-3",
    time: { es: "hoy 07:55", en: "today 07:55" },
    dateTime: "2026-12-08T07:55",
    level: "warn",
    label: { es: "Servidor MCP caído", en: "MCP server down" },
    code: "tools.mcp_down",
    client: clients.orbe,
    subject: ["mcp_server", "mcp_2d7e90"],
    data: [{ key: "code", value: "timeout" }],
  },
  {
    id: "evt-4",
    time: { es: "hoy 03:15", en: "today 03:15" },
    dateTime: "2026-12-08T03:15",
    level: "info",
    label: { es: "Purga diaria completada", en: "Daily purge completed" },
    code: "privacy.purged",
    data: [
      { key: "conversations", value: "14" },
      { key: "leads", value: "3" },
    ],
  },
  {
    id: "evt-5",
    time: { es: "ayer 18:30", en: "yesterday 18:30" },
    dateTime: "2026-12-07T18:30",
    level: "warn",
    label: { es: "Envío de contacto fallido", en: "Contact delivery failed" },
    code: "leads.delivery_failed",
    client: clients.alameda,
    subject: ["lead", "led_6m1z9c"],
    data: [{ key: "code", value: "http_502" }],
  },
  {
    id: "evt-alert-gone",
    time: { es: "ayer 14:20", en: "yesterday 14:20" },
    dateTime: "2026-12-07T14:20",
    level: "warn",
    label: { es: "Alerta de una automatización", en: "Automation alert" },
    code: "alerts.received",
    client: clients.ribera,
    subject: ["alert", "6d5c4b3a-2918-4716-8514-131211100908"],
    alert: "gone",
    data: [],
  },
  {
    id: "evt-6",
    time: { es: "ayer 12:04", en: "yesterday 12:04" },
    dateTime: "2026-12-07T12:04",
    level: "error",
    label: { es: "No se pudo extraer el texto del documento", en: "The document's text could not be extracted" },
    code: "knowledge.extraction_failed",
    client: clients.sol,
    subject: ["document", "doc_9a4t2k"],
    data: [{ key: "code", value: "encrypted" }],
  },
  {
    id: "evt-7",
    time: { es: "6 dic", en: "6 Dec" },
    dateTime: "2026-12-06T09:10",
    level: "info",
    // An event the catalogue has no label for: the row falls back to the raw code.
    label: { es: "conversations.transcript_viewed", en: "conversations.transcript_viewed" },
    code: "conversations.transcript_viewed",
    client: clients.alameda,
    subject: ["conversation", "cnv_8h5r1b"],
    data: [],
  },
];

/** An alert's row: its title (linked) over its source, or the words for a deleted one, without a link. */
function withAlert(lang: Lang, base: ActivitySubject, alert: Event["alert"]): ActivitySubject {
  if (alert === undefined) return base;
  if (alert === "gone") return { type: base.type, id: base.id, name: deletedAlert[lang], gone: true };
  return { ...base, name: alert.title, meta: alert.source };
}

/** Newest first; `level` keeps one level, as the filter does. */
export function eventRows(lang: Lang, level?: EventRow["level"]): EventRow[] {
  return events
    .filter((e) => level === undefined || e.level === level)
    .map((e) => ({
      id: e.id,
      time: e.time[lang],
      dateTime: e.dateTime,
      level: e.level,
      label: e.label[lang],
      code: e.code,
      client: e.client,
      subject: e.subject && withAlert(lang, subject(lang, e.subject[0], e.subject[1]), e.alert),
      data: e.data,
    }));
}

type Change = {
  id: string;
  time: ByLang;
  dateTime: string;
  actor: ChangeRow["actor"];
  label: ByLang;
  code: string;
  subject?: [keyof typeof types, string, boolean?];
  fields: string[];
};

const nuria = "Nuria Vidal (muestra)";

const changes: Change[] = [
  {
    id: "chg-1",
    time: { es: "hoy 10:20", en: "today 10:20" },
    dateTime: "2026-12-08T10:20",
    actor: { kind: "user", name: sample.admin },
    label: { es: "Bot actualizado", en: "Bot updated" },
    code: "bots.update",
    subject: ["bot", "bot_4k9x2m7q"],
    fields: ["monthly_cap", "fallback_models"],
  },
  {
    id: "chg-2",
    time: { es: "hoy 03:16", en: "today 03:16" },
    dateTime: "2026-12-08T03:16",
    actor: { kind: "system" },
    label: { es: "Herramienta desactivada por un trabajo", en: "Tool disabled by a job" },
    code: "tools.auto_disable",
    subject: ["tool", "tol_8f2c1a"],
    fields: ["enabled"],
  },
  {
    id: "chg-3",
    time: { es: "ayer 17:45", en: "yesterday 17:45" },
    dateTime: "2026-12-07T17:45",
    actor: { kind: "user", name: sample.admin },
    label: { es: "Datos de una persona borrados", en: "A person's data erased" },
    code: "privacy.erase",
    // The contact is gone: nothing to link to.
    subject: ["lead", "led_6m1z9c", false],
    fields: [],
  },
  {
    id: "chg-4",
    time: { es: "ayer 11:08", en: "yesterday 11:08" },
    dateTime: "2026-12-07T11:08",
    actor: { kind: "deleted" },
    label: { es: "Cliente actualizado", en: "Client updated" },
    code: "clients.update",
    subject: ["client", "cli_2w8n5v"],
    fields: ["name", "coat"],
  },
  {
    id: "chg-5",
    time: { es: "6 dic", en: "6 Dec" },
    dateTime: "2026-12-06T16:30",
    actor: { kind: "user", name: nuria },
    label: { es: "Contraseña cambiada", en: "Password changed" },
    code: "users.password_change",
    fields: [],
  },
  {
    id: "chg-6",
    time: { es: "5 dic", en: "5 Dec" },
    dateTime: "2026-12-05T10:02",
    actor: { kind: "user", name: sample.admin },
    label: { es: "Servidor MCP añadido", en: "MCP server added" },
    code: "tools.mcp_create",
    subject: ["mcp_server", "mcp_2d7e90"],
    fields: ["name", "url", "prefix", "headers"],
  },
];

export function changeRows(lang: Lang): ChangeRow[] {
  return changes.map((c) => ({
    id: c.id,
    time: c.time[lang],
    dateTime: c.dateTime,
    actor: c.actor,
    label: c.label[lang],
    code: c.code,
    subject: c.subject && subject(lang, c.subject[0], c.subject[1], c.subject[2] ?? true),
    fields: c.fields,
  }));
}

export const range = { from: "2026-12-01", to: "2026-12-08" };

export const clientOptions = Object.values(clients).map((name) => ({ value: name, label: name }));
export const coreOptions = ["alerts", "conversations", "knowledge", "leads", "models", "privacy", "tools"].map((core) => ({ value: core, label: core }));
/** The users; the page adds "all" and the jobs, which are worded per language. */
export const actorOptions = [
  { value: "admin", label: sample.admin },
  { value: "nuria", label: nuria },
];
export const subjectTypeOptions = (lang: Lang) =>
  Object.entries(types).map(([value, t]) => ({ value, label: t.label[lang] }));
