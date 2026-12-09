// Texts of the Ajustes template page (es/en). Gallery only.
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
  billing: {
    frame: {
      title: "Ajustes",
      subtitle: "Facturación, Railway y analítica de la instancia",
      tabsLabel: "Secciones de ajustes",
      tabs: { billing: "Facturación", railway: "Railway", analytics: "Analítica" },
    },
    form: {
      title: "Precio y moneda",
      currency: {
        label: "Moneda",
        warning:
          "Cambiar la moneda no convierte las cuotas: una cuota de 80 € pasaría a ser de 80 $. Revisa la cuota por defecto y la de cada cliente después de cambiarla.",
      },
      openrouterFee: { label: "Comisión de OpenRouter (%)", help: "Se suma al coste de la IA antes del margen." },
      defaultFee: { label: "Cuota mensual por defecto ({currency})", help: "La usan los clientes que no tienen cuota propia." },
      defaultMargin: { label: "Margen por defecto (%)", help: "Lo usan los clientes que no tienen margen propio." },
      taxes: {
        label: "Impuestos",
        excluded: "No incluidos",
        included: "Incluidos",
        help: "Es lo que lee el cliente junto a su estimación de consumo.",
      },
      submit: "Guardar",
      submitting: "Guardando…",
    },
    fx: {
      title: "Tipo de cambio",
      rate: "1 EUR = {rate} USD",
      date: "Tipo del {date}",
      source: "Fuente: BCE",
      disclaimer: "Los tipos se publican solo a título informativo.",
      empty:
        "Aún no hay ningún tipo guardado. Se descargan solos cada día hábil; hasta entonces la IA y la infraestructura de cada cliente se muestran «sin tipo de cambio».",
    },
  },
  railway: {
    frame: {
      title: "Ajustes",
      subtitle: "Facturación, Railway y analítica de la instancia",
      tabsLabel: "Secciones de ajustes",
      tabs: { billing: "Facturación", railway: "Railway", analytics: "Analítica" },
    },
    connection: {
      title: "Conexión con Railway",
      status: { connected: "Conectado", failed: "Fallo", disconnected: "Desconectado" },
      labels: { workspace: "Workspace", lastSync: "Última sincronización", error: "Último error" },
      never: "Nunca",
      explain: {
        connected: "El uso de los proyectos se lee cada hora. El token no se vuelve a mostrar.",
        failed: "La última lectura falló. Se conservan los datos anteriores y se reintenta cada hora; si el token ya no vale, pega uno nuevo.",
        disconnected: "Sin conexión, cada cliente puede tener un importe manual de infraestructura o ninguno.",
      },
      warning: {
        title: "Un token de workspace puede modificar todos los proyectos del workspace, incluido el de BubbleChat.",
        text: "Railway no ofrece tokens de solo lectura. BubbleChat solo lo usa para leer el uso, pero el token vale para más.",
        advice: "Lo más seguro es crear un workspace solo para los proyectos de los clientes y pegar su token aquí.",
      },
      sync: { label: "Sincronizar ahora", pending: "Sincronizando…" },
      disconnect: {
        trigger: "Desconectar",
        title: "¿Desconectar Railway?",
        description:
          "Se borra el token. Los clientes vinculados a proyectos conservan el uso ya leído, pero no se leerá más hasta que vuelvas a conectar.",
        confirm: "Desconectar",
      },
      cancel: "Cancelar",
      connect: {
        title: "Conectar con un token de workspace",
        token: "Token de workspace",
        tokenHelp: "Se guarda cifrado y no se vuelve a mostrar.",
        workspace: "Id del workspace",
        workspaceHelp: "Lo encuentras en la URL del workspace en Railway.",
        submit: "Conectar",
        submitting: "Conectando…",
      },
    },
    projects: {
      title: "Proyectos y servicios",
      refreshed: "Actualizado {when}",
      refresh: { label: "Actualizar", pending: "Actualizando…" },
      columns: { project: "Proyecto", services: "Servicios", clients: "Vinculado a" },
      noServices: "Sin servicios",
      unlinked: "Sin cliente",
      deleted: "Eliminado",
      empty: "Aún no hay proyectos en la lista. Pulsa «Actualizar» para leerlos de Railway.",
      emptyDisconnected: "Conecta Railway para ver sus proyectos y servicios.",
    },
    prices: {
      title: "Precios por medida",
      aside: "USD por unidad",
      columns: { measurement: "Medida", unit: "Unidad", price: "Precio", from: "Vigente desde" },
      form: {
        title: "Precio nuevo",
        measurement: "Medida",
        price: "Precio (USD por unidad)",
        priceHelp: "Un decimal con punto, por ejemplo 0.000500.",
        effective: "Se aplica desde el {date}, el primer día del mes en curso. Los meses cerrados no cambian.",
        submit: "Guardar precio",
        submitting: "Guardando…",
      },
    },
  },
  analytics: {
    frame: {
      title: "Ajustes",
      subtitle: "Facturación, Railway y analítica de la instancia",
      tabsLabel: "Secciones de ajustes",
      tabs: { billing: "Facturación", railway: "Railway", analytics: "Analítica" },
    },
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
  billing: {
    frame: {
      title: "Settings",
      subtitle: "Billing, Railway and analytics of the instance",
      tabsLabel: "Settings sections",
      tabs: { billing: "Billing", railway: "Railway", analytics: "Analytics" },
    },
    form: {
      title: "Price and currency",
      currency: {
        label: "Currency",
        warning:
          "Changing the currency does not convert the fees: a fee of €80 would become $80. Review the default fee and each client's after changing it.",
      },
      openrouterFee: { label: "OpenRouter fee (%)", help: "Added to the AI cost before the margin." },
      defaultFee: { label: "Default monthly fee ({currency})", help: "Used by clients with no fee of their own." },
      defaultMargin: { label: "Default margin (%)", help: "Used by clients with no margin of their own." },
      taxes: {
        label: "Taxes",
        excluded: "Not included",
        included: "Included",
        help: "It is what the client reads next to their usage estimate.",
      },
      submit: "Save",
      submitting: "Saving…",
    },
    fx: {
      title: "Exchange rate",
      rate: "1 EUR = {rate} USD",
      date: "Rate of {date}",
      source: "Source: ECB",
      disclaimer: "Rates are published for information purposes only.",
      empty:
        "No rate has been saved yet. They are downloaded on their own every business day; until then each client's AI and infrastructure show “no exchange rate”.",
    },
  },
  railway: {
    frame: {
      title: "Settings",
      subtitle: "Billing, Railway and analytics of the instance",
      tabsLabel: "Settings sections",
      tabs: { billing: "Billing", railway: "Railway", analytics: "Analytics" },
    },
    connection: {
      title: "Railway connection",
      status: { connected: "Connected", failed: "Failed", disconnected: "Disconnected" },
      labels: { workspace: "Workspace", lastSync: "Last sync", error: "Last error" },
      never: "Never",
      explain: {
        connected: "Project usage is read every hour. The token is never shown again.",
        failed: "The last read failed. Earlier data is kept and it retries every hour; if the token no longer works, paste a new one.",
        disconnected: "Without a connection each client can have a manual infrastructure amount or none.",
      },
      warning: {
        title: "A workspace token can modify every project of the workspace, including BubbleChat's.",
        text: "Railway has no read-only tokens. BubbleChat only uses it to read usage, but the token can do more.",
        advice: "The safest setup is a workspace just for client projects, with its token pasted here.",
      },
      sync: { label: "Sync now", pending: "Syncing…" },
      disconnect: {
        trigger: "Disconnect",
        title: "Disconnect Railway?",
        description:
          "The token is deleted. Clients linked to projects keep the usage already read, but nothing new is read until you connect again.",
        confirm: "Disconnect",
      },
      cancel: "Cancel",
      connect: {
        title: "Connect with a workspace token",
        token: "Workspace token",
        tokenHelp: "It is stored encrypted and never shown again.",
        workspace: "Workspace id",
        workspaceHelp: "You find it in the workspace URL in Railway.",
        submit: "Connect",
        submitting: "Connecting…",
      },
    },
    projects: {
      title: "Projects and services",
      refreshed: "Refreshed {when}",
      refresh: { label: "Refresh", pending: "Refreshing…" },
      columns: { project: "Project", services: "Services", clients: "Linked to" },
      noServices: "No services",
      unlinked: "No client",
      deleted: "Deleted",
      empty: "No projects in the list yet. Press “Refresh” to read them from Railway.",
      emptyDisconnected: "Connect Railway to see its projects and services.",
    },
    prices: {
      title: "Prices per measure",
      aside: "USD per unit",
      columns: { measurement: "Measure", unit: "Unit", price: "Price", from: "Effective from" },
      form: {
        title: "New price",
        measurement: "Measure",
        price: "Price (USD per unit)",
        priceHelp: "A decimal with a dot, for example 0.000500.",
        effective: "It applies from {date}, the first day of the current month. Closed months do not change.",
        submit: "Save price",
        submitting: "Saving…",
      },
    },
  },
  analytics: {
    frame: {
      title: "Settings",
      subtitle: "Billing, Railway and analytics of the instance",
      tabsLabel: "Settings sections",
      tabs: { billing: "Billing", railway: "Railway", analytics: "Analytics" },
    },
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
