// Sample alerts for the alert detail page. Fictional; the text stays as an automation would send it, in any language.
import { executionLink } from "@/app/(panel)/activity/alerts/[id]/_view";
import type { AlertDetailTemplateProps } from "@/ui/templates/activity/AlertDetailTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";
import { T } from "../_sample-b";

export const STATES = ["full", "minimal", "rtl", "text-url"] as const;
export type AlertState = (typeof STATES)[number];

export const LABELS: Record<Lang, Record<AlertState | "label", string>> = {
  es: { label: "Estados de la plantilla", full: "Completa", minimal: "Sin bot, detalle ni enlace", rtl: "Texto de derecha a izquierda", "text-url": "URL que no es enlace" },
  en: { label: "Template states", full: "Complete", minimal: "No bot, detail or link", rtl: "Right-to-left text", "text-url": "URL that is not a link" },
};

const TIMES: Record<Lang, { first: string; last: string; declared: string }> = {
  es: { first: "8 dic 2026, 9:02:11", last: "8 dic 2026, 9:47:30", declared: "8 dic 2026, 9:47:28" },
  en: { first: "Dec 8, 2026, 9:02:11 AM", last: "Dec 8, 2026, 9:47:30 AM", declared: "Dec 8, 2026, 9:47:28 AM" },
};

/** What an automation sent, as the core keeps it. Fictional; the text stays as sent, in any language. */
export function alertSample(lang: Lang, state: AlertState): Omit<AlertDetailTemplateProps, "backHref" | "deleteAction" | "texts"> {
  const t = TIMES[lang];
  const times = {
    firstReceived: { text: t.first, dateTime: "2026-12-08T09:02:11Z" },
    lastReceived: { text: t.last, dateTime: "2026-12-08T09:47:30Z" },
  };
  const client = { name: sample.client.name, href: `${T}/client` };
  if (state === "minimal") {
    return { title: "Scheduled sync failed", source: "Make · Inventory", detail: null, level: "warn", client, bot: null, occurrences: "1", ...times, lastReceived: times.firstReceived, declaredAt: null, url: null };
  }
  if (state === "rtl") {
    return { title: "שגיאה בצומת קריאה", source: "n8n · זרימה", detail: "לא ניתן לקרוא את הגיליון", level: "error", client, bot: { name: sample.bot, href: `${T}/bot` }, occurrences: "3", ...times, declaredAt: null, url: executionLink("https://n8n.example.com/workflow/7/executions/88") };
  }
  return {
    title: 'Node "Read sheet" failed',
    source: "n8n · Orders",
    detail: "The sheet could not be read: permission denied\nRetried 3 times.",
    level: "error",
    client,
    bot: { name: sample.bot, href: `${T}/bot` },
    occurrences: "12",
    ...times,
    declaredAt: { text: t.declared, dateTime: "2026-12-08T09:47:28Z" },
    url: executionLink(state === "text-url" ? "n8n.example.com/workflow/12/executions/345" : "https://n8n.example.com/workflow/12/executions/345"),
  };
}

