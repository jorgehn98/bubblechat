// Texts of the money view of the clients template page (es/en). Gallery only.
import type { BillingTexts } from "@/ui/templates/clients/ClientsBilling";

import type { Lang } from "../../_copy";

type BillingCopy = {
  texts: BillingTexts;
  subtitle: string;
  /** Right of the table title. */
  meta: string;
  kpis: {
    title: string;
    meta: string;
    labels: [string, string, string, string];
    /** "Cuotas {fee} + uso con margen {usage}" and the rest of the deltas. */
    toDate: (fee: string, usage: string) => string;
    forecast: string;
    margin: (margin: string) => string;
    bots: (n: number) => string;
    retry: string;
    error: string;
    noRate: string;
  };
  freshness: { openrouter: string; openrouterLate: string; railway: string; railwayOff: string; ecb: string };
  notices: {
    railway: { text: string; action: string };
    unreconciled: string;
    noRate: { text: string; action: string };
    error: { text: string; action: string };
  };
  findings: {
    anomaly: { label: string; text: string; action: string };
    errors: { count: number; label: string; text: string; action: string };
    uncapped: { label: string; text: string; action: string };
  };
  errors: (n: number) => string;
  percent: (n: number) => string;
};

const es: BillingCopy = {
  texts: {
    columns: {
      bots: "Bots",
      conversations: "Conversaciones",
      fee: "Cuota",
      infra: "Infra",
      ai: "IA a coste",
      margin: "Margen",
      today: "Hasta hoy",
      forecast: "Previsto",
      errors: "Errores",
    },
    total: "Total",
    marks: {
      "no-source": "Sin fuente de infraestructura",
      unreconciled: "Incluye días sin cuadrar (estimación)",
      "instance-key": "Usa la clave de la instancia",
      "no-rate": "Sin tipo de cambio",
    },
    formula: "Total = cuota + (infra + IA × {commission}) × (1 + margen). La IA se muestra a coste de OpenRouter, sin su comisión.",
  },
  subtitle: "4 clientes y 7 bots · diciembre de 2026, día 8 de 31",
  meta: "Importes del 1 al 8 de diciembre, en euros",
  kpis: {
    title: "Diciembre hasta hoy",
    meta: "del 1 al 8, todos los clientes",
    labels: ["A cobrar hasta hoy", "Previsto a 31 de diciembre", "Coste real (infra + IA)", "Conversaciones"],
    toDate: (fee, usage) => `Cuotas ${fee} + uso con margen ${usage}`,
    forecast: "Si sigue el ritmo de los últimos 14 días",
    margin: (margin) => `Margen ganado: ${margin}`,
    bots: (n) => `En ${n} bots`,
    retry: "Reintentar",
    error: "No se han podido actualizar las cifras del mes. Último dato bueno: hoy, 09:40.",
    noRate: "Sin tipo de cambio",
  },
  freshness: {
    openrouter: "OpenRouter cuadrado hasta el 7 dic",
    openrouterLate: "OpenRouter cuadrado hasta el 5 dic",
    railway: "Railway leído hace 12 min",
    railwayOff: "Railway sin conectar, último dato el 5 dic",
    ecb: "BCE: tipo del 7 dic (1,0832 USD por EUR)",
  },
  notices: {
    railway: {
      text: "Railway no está conectado: la infraestructura de los últimos 3 días no se cuenta todavía, así que lo que cobras hasta hoy puede quedarse corto.",
      action: "Conectar Railway",
    },
    unreconciled: "Faltan 2 días por cuadrar con OpenRouter: las filas marcadas incluyen una estimación de esos días.",
    noRate: { text: "Sin tipo de cambio del BCE: no se calcula la IA ni la infraestructura, así que los totales no se muestran.", action: "Ver los ajustes de facturación" },
    error: { text: "No se han podido actualizar los importes. Se muestra el último dato bueno, de hoy a las 09:40.", action: "Reintentar" },
  },
  findings: {
    anomaly: {
      label: "Lo que se sale de lo normal",
      text: "El bot Faro de Lumbre Norte lleva 4,10 USD hoy, 6 veces su media.",
      action: "Ver el bot",
    },
    errors: { count: 3, label: "Lo que falla hoy", text: "3 errores en las últimas 24 h", action: "Ver en Actividad" },
    uncapped: {
      label: "Lo que pide atención",
      text: "2 bots con clave propia no tienen tope de gasto: Mostrador y Citas.",
      action: "Poner un tope",
    },
  },
  errors: (n) => (n === 1 ? "1 error" : `${n} errores`),
  percent: (n) => `${n} %`,
};

const en: BillingCopy = {
  texts: {
    columns: {
      bots: "Bots",
      conversations: "Conversations",
      fee: "Fee",
      infra: "Infra",
      ai: "AI at cost",
      margin: "Margin",
      today: "So far",
      forecast: "Forecast",
      errors: "Errors",
    },
    total: "Total",
    marks: {
      "no-source": "No infrastructure source",
      unreconciled: "Includes unreconciled days (estimate)",
      "instance-key": "Uses the instance key",
      "no-rate": "No exchange rate",
    },
    formula: "Total = fee + (infra + AI × {commission}) × (1 + margin). AI is shown at OpenRouter's cost, without its commission.",
  },
  subtitle: "4 clients and 7 bots · December 2026, day 8 of 31",
  meta: "Amounts from 1 to 8 December, in euros",
  kpis: {
    title: "December so far",
    meta: "1 to 8, all clients",
    labels: ["To bill so far", "Forecast for 31 December", "Real cost (infra + AI)", "Conversations"],
    toDate: (fee, usage) => `Fees ${fee} + usage with margin ${usage}`,
    forecast: "If the last 14 days' pace holds",
    margin: (margin) => `Margin earned: ${margin}`,
    bots: (n) => `In ${n} bots`,
    retry: "Retry",
    error: "The month's figures could not be refreshed. Last good data: today, 09:40.",
    noRate: "No exchange rate",
  },
  freshness: {
    openrouter: "OpenRouter reconciled up to 7 Dec",
    openrouterLate: "OpenRouter reconciled up to 5 Dec",
    railway: "Railway read 12 min ago",
    railwayOff: "Railway disconnected, last data 5 Dec",
    ecb: "ECB: rate of 7 Dec (1.0832 USD per EUR)",
  },
  notices: {
    railway: {
      text: "Railway is not connected: the infrastructure of the last 3 days is not counted yet, so what you bill so far may fall short.",
      action: "Connect Railway",
    },
    unreconciled: "2 days are still to be reconciled with OpenRouter: the marked rows include an estimate for those days.",
    noRate: { text: "No ECB exchange rate: AI and infrastructure are not computed, so the totals are not shown.", action: "See billing settings" },
    error: { text: "The amounts could not be refreshed. The last good data is shown, from today at 09:40.", action: "Retry" },
  },
  findings: {
    anomaly: {
      label: "What is out of the ordinary",
      text: "The bot Faro of Lumbre Norte is at 4.10 USD today, 6 times its average.",
      action: "See the bot",
    },
    errors: { count: 3, label: "What fails today", text: "3 errors in the last 24 h", action: "See in Activity" },
    uncapped: {
      label: "What needs attention",
      text: "2 bots with their own key have no spend cap: Mostrador and Citas.",
      action: "Set a cap",
    },
  },
  errors: (n) => (n === 1 ? "1 error" : `${n} errors`),
  percent: (n) => `${n}%`,
};

export const billingCopy: Record<Lang, BillingCopy> = { es, en };
