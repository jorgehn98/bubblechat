// Texts of the Ajustes template page (es/en). Gallery only.
import { dictionary } from "@/platform/i18n";
import type { AnalyticsSettingsTexts } from "@/ui/templates/settings/AnalyticsSettingsTemplate";
import type { BillingSettingsTexts } from "@/ui/templates/settings/BillingSettingsTemplate";
import type { RailwaySettingsTexts } from "@/ui/templates/settings/RailwaySettingsTemplate";

import type { Lang } from "../../_copy";

export const SETTINGS_STATES = [
  "billing",
  "billing-no-fx",
  "billing-error",
  "railway",
  "railway-failed",
  "railway-off",
  "railway-refused",
  "analytics-on",
  "analytics-off",
  "analytics-error",
] as const;
export type SettingsState = (typeof SETTINGS_STATES)[number];

type SettingsCopy = {
  statesLabel: string;
  states: Record<SettingsState, string>;
  billing: BillingSettingsTexts;
  railway: RailwaySettingsTexts;
  analytics: AnalyticsSettingsTexts;
  /** The sentences the page's mock results use. */
  sample: {
    railwayError: { text: string; code: string };
    tokenRefused: string;
    feeInvalid: string;
    modelInvalid: string;
    idleInvalid: string;
    measurements: Array<{ value: string; label: string }>;
    fromStart: string;
  };
};

/** The panel's frame, with the analytics page the gallery already shows. */
const frame = (lang: Lang) => ({
  ...dictionary(lang).settingsFrame,
  subtitle: lang === "es" ? "Facturación, Railway y analítica de la instancia" : "Billing, Railway and analytics of the instance",
});

const es: SettingsCopy = {
  statesLabel: "Estados de la plantilla",
  states: {
    billing: "Facturación",
    "billing-no-fx": "Facturación · sin tipo del BCE",
    "billing-error": "Facturación · error de validación",
    railway: "Railway · conectado",
    "railway-failed": "Railway · fallo de sincronización",
    "railway-off": "Railway · desconectado",
    "railway-refused": "Railway · token rechazado",
    "analytics-on": "Analítica · encendida",
    "analytics-off": "Analítica · apagada",
    "analytics-error": "Analítica · error de validación",
  },
  billing: { frame: frame("es"), form: dictionary("es").billingSettings.form, fx: dictionary("es").billingSettings.fx },
  railway: {
    frame: frame("es"),
    connection: dictionary("es").railwaySettings.connection,
    projects: dictionary("es").railwaySettings.projects,
    prices: dictionary("es").railwaySettings.prices,
  },
  analytics: {
    frame: frame("es"),
    title: "Analítica con IA",
    status: { on: "Encendida", off: "Apagada" },
    explain: {
      on: "Cuando una conversación lleva un rato inactiva, el modelo la resume y anota su intención, su sentimiento y las preguntas sin respuesta.",
      off: "Apagada: no se analiza ninguna conversación y no se gasta nada. Pega un modelo para encenderla.",
    },
    model: {
      label: "Modelo de analítica",
      help: "Id del modelo de OpenRouter con la forma proveedor/modelo (por ejemplo qwen/qwen4-35b-a3b). Vacío apaga la analítica. Un modelo barato basta.",
      link: "Ver los modelos en OpenRouter",
      newTab: "(se abre en una pestaña nueva)",
    },
    idle: {
      label: "Minutos de inactividad",
      help: "Una conversación se analiza cuando lleva este tiempo sin mensajes. De 10 a 240; 30 por defecto.",
    },
    cost: "El gasto de la analítica se cuenta aparte, como «analítica», en el desglose de cada cliente, y suma al tope de gasto de su bot.",
    submit: "Guardar",
    submitting: "Guardando…",
  },
  sample: {
    railwayError: { text: "Railway rechazó el token: ya no es válido o no tiene acceso al workspace.", code: "graphql_unauthorized" },
    tokenRefused: "Railway no acepta este token. Comprueba que es un token de workspace y que el id del workspace es el suyo.",
    feeInvalid: "Escribe un número entre 0 y 100.",
    modelInvalid: "El id no tiene la forma proveedor/modelo, por ejemplo qwen/qwen4-35b-a3b.",
    idleInvalid: "Escribe un número entero de minutos entre 10 y 240.",
    measurements: [
      { value: "CPU_USAGE", label: "CPU (vCPU·minuto)" },
      { value: "MEMORY_USAGE_GB", label: "Memoria (GB·minuto)" },
      { value: "DISK_USAGE_GB", label: "Disco (GB·minuto)" },
      { value: "BACKUP_USAGE_GB", label: "Copias (GB·minuto)" },
      { value: "NETWORK_TX_GB", label: "Salida de red (GB)" },
    ],
    fromStart: "Desde el inicio",
  },
};

const en: SettingsCopy = {
  statesLabel: "Template states",
  states: {
    billing: "Billing",
    "billing-no-fx": "Billing · no ECB rate",
    "billing-error": "Billing · validation error",
    railway: "Railway · connected",
    "railway-failed": "Railway · sync failure",
    "railway-off": "Railway · disconnected",
    "railway-refused": "Railway · token refused",
    "analytics-on": "Analytics · on",
    "analytics-off": "Analytics · off",
    "analytics-error": "Analytics · validation error",
  },
  billing: { frame: frame("en"), form: dictionary("en").billingSettings.form, fx: dictionary("en").billingSettings.fx },
  railway: {
    frame: frame("en"),
    connection: dictionary("en").railwaySettings.connection,
    projects: dictionary("en").railwaySettings.projects,
    prices: dictionary("en").railwaySettings.prices,
  },
  analytics: {
    frame: frame("en"),
    title: "AI analytics",
    status: { on: "On", off: "Off" },
    explain: {
      on: "Once a conversation has been idle for a while, the model summarises it and notes its intent, sentiment and unanswered questions.",
      off: "Off: no conversation is analysed and nothing is spent. Paste a model to switch it on.",
    },
    model: {
      label: "Analytics model",
      help: "The id of the OpenRouter model in the form provider/model (for example qwen/qwen4-35b-a3b). Empty switches analytics off. A cheap model is enough.",
      link: "Browse the models on OpenRouter",
      newTab: "(opens in a new tab)",
    },
    idle: {
      label: "Idle minutes",
      help: "A conversation is analysed once it has had no messages for this long. From 10 to 240; 30 by default.",
    },
    cost: "Analytics spend is counted apart, as “analytics”, in each client's breakdown, and adds to its bot's spend cap.",
    submit: "Save",
    submitting: "Saving…",
  },
  sample: {
    railwayError: { text: "Railway rejected the token: it is no longer valid or has no access to the workspace.", code: "graphql_unauthorized" },
    tokenRefused: "Railway does not accept this token. Check that it is a workspace token and that the workspace id is its own.",
    feeInvalid: "Enter a number between 0 and 100.",
    modelInvalid: "The id is not in the form provider/model, for example qwen/qwen4-35b-a3b.",
    idleInvalid: "Enter a whole number of minutes between 10 and 240.",
    measurements: [
      { value: "CPU_USAGE", label: "CPU (vCPU·minute)" },
      { value: "MEMORY_USAGE_GB", label: "Memory (GB·minute)" },
      { value: "DISK_USAGE_GB", label: "Disk (GB·minute)" },
      { value: "BACKUP_USAGE_GB", label: "Backups (GB·minute)" },
      { value: "NETWORK_TX_GB", label: "Network egress (GB)" },
    ],
    fromStart: "Since the start",
  },
};

export const copy: Record<Lang, SettingsCopy> = { es, en };
