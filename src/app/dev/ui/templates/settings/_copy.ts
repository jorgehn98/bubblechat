// Texts of the Ajustes template page (es/en). Gallery only.
import { dictionary } from "@/platform/i18n";
import type { AnalyticsSettingsTexts } from "@/ui/templates/settings/AnalyticsSettingsTemplate";
import type { BillingSettingsTexts } from "@/ui/templates/settings/BillingSettingsTemplate";
import type { McpAccessTexts } from "@/ui/templates/settings/McpAccessTemplate";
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
  "mcp",
  "mcp-empty",
  "mcp-created",
  "mcp-limit",
  "mcp-error",
  "brand",
  "brand-near-red",
] as const;
export type SettingsState = (typeof SETTINGS_STATES)[number];

type SettingsCopy = {
  statesLabel: string;
  states: Record<SettingsState, string>;
  billing: BillingSettingsTexts;
  railway: RailwaySettingsTexts;
  analytics: AnalyticsSettingsTexts;
  mcp: McpAccessTexts;
  /** The brand card, composed by the gallery: the real settings screen is not a template yet. */
  brand: {
    subtitle: string;
    title: string;
    panelName: string;
    panelNameHelp: string;
    accent: string;
    accentHelp: string;
    accentWarning: string;
  };
  /** The sentences the page's mock results use. */
  sample: {
    railwayError: { text: string; code: string };
    tokenRefused: string;
    feeInvalid: string;
    modelInvalid: string;
    idleInvalid: string;
    nameInvalid: string;
    measurements: Array<{ value: string; label: string }>;
    fromStart: string;
  };
};

/** The panel's frame, with the analytics and MCP pages the gallery already shows. */
const frame = (lang: Lang) => {
  const panel = dictionary(lang).settingsFrame;
  return {
    ...panel,
    subtitle:
      lang === "es"
        ? "Facturación, Railway, analítica y acceso MCP de la instancia"
        : "Billing, Railway, analytics and MCP access of the instance",
    tabs: { ...panel.tabs, mcp: lang === "es" ? "Acceso MCP" : "MCP access" },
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
    mcp: "MCP · tokens",
    "mcp-empty": "MCP · sin tokens",
    "mcp-created": "MCP · token creado",
    "mcp-limit": "MCP · límite de tokens",
    "mcp-error": "MCP · error de validación",
    brand: "Marca",
    "brand-near-red": "Marca · acento cerca del rojo",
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
  mcp: {
    frame: frame("es"),
    tokens: {
      title: "Tokens",
      columns: {
        name: "Nombre",
        prefix: "Prefijo",
        personalData: "Datos personales",
        created: "Creado",
        lastUsed: "Último uso",
        expires: "Caduca",
        status: "Estado",
        actions: "Acciones",
      },
      personalData: { yes: "Sí", no: "No" },
      status: { active: "Activo", revoked: "Revocado", expired: "Caducado" },
      neverUsed: "Nunca",
      empty: "Aún no hay tokens. Crea uno para consultar la instancia desde un cliente MCP.",
      revoke: {
        trigger: "Revocar",
        title: "¿Revocar «{name}»?",
        description: "Los clientes que usan este token dejan de funcionar al momento. No se puede deshacer.",
        confirm: "Revocar",
        cancel: "Cancelar",
      },
    },
    create: {
      title: "Crear token",
      name: { label: "Nombre", help: "Para reconocer dónde se usa. De 1 a 60 caracteres." },
      personalData: {
        label: "Incluir datos personales",
        warning:
          "Con la casilla marcada, el texto de las conversaciones y los campos de los contactos salen de la instancia hacia tu cliente MCP y, a través de él, hacia el proveedor del modelo que use ese cliente.",
      },
      expiry: { label: "Caducidad", none: "Sin caducidad", days: "{days} días" },
      submit: "Crear token",
      submitting: "Creando…",
      limit: "Ya hay 10 tokens activos, el máximo. Revoca uno para crear otro.",
    },
    created: {
      title: "Token «{name}» creado",
      open: "Ver el token creado",
      close: "Cerrar",
      once: "Cópialo ahora: solo se muestra esta vez, porque BubbleChat guarda únicamente su hash.",
      personalData: "Este token devuelve datos personales: conversaciones y contactos pueden llegar al proveedor del modelo de tu cliente MCP.",
      token: "Token",
      endpoint: "URL del servidor MCP",
      copy: "Copiar",
      copied: "Copiado",
      copyWhat: { token: "el token", endpoint: "la URL", example: "el ejemplo de {label}" },
    },
    connect: {
      title: "Cómo conectar",
      url: "URL del servidor MCP",
      scope: { label: "Alcance", text: "Solo lectura: ningún token puede cambiar nada de la instancia." },
      limit: { label: "Límite", text: "60 peticiones por minuto y token." },
      lifetime: {
        label: "Contraseña y reset-admin",
        text: "Cambiar la contraseña o ejecutar reset-admin no revoca los tokens: revócalos aquí.",
      },
    },
  },
  brand: {
    subtitle: "Marca de la instancia",
    title: "Marca",
    panelName: "Nombre del panel",
    panelNameHelp: "Se ve en la barra lateral, en el acceso y en la pestaña del navegador. Vacío: BubbleChat.",
    accent: "Color de acento",
    accentHelp: "En formato #RRGGBB. Vacío: el acento por defecto.",
    accentWarning: "Este acento se parece al rojo de error: los botones principales y los errores se confundirán. Elige otro tono si puedes.",
  },
  sample: {
    nameInvalid: "Escribe un nombre de entre 1 y 60 caracteres.",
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
    mcp: "MCP · tokens",
    "mcp-empty": "MCP · no tokens",
    "mcp-created": "MCP · token created",
    "mcp-limit": "MCP · token limit",
    "mcp-error": "MCP · validation error",
    brand: "Brand",
    "brand-near-red": "Brand · accent near the red",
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
  mcp: {
    frame: frame("en"),
    tokens: {
      title: "Tokens",
      columns: {
        name: "Name",
        prefix: "Prefix",
        personalData: "Personal data",
        created: "Created",
        lastUsed: "Last used",
        expires: "Expires",
        status: "Status",
        actions: "Actions",
      },
      personalData: { yes: "Yes", no: "No" },
      status: { active: "Active", revoked: "Revoked", expired: "Expired" },
      neverUsed: "Never",
      empty: "No tokens yet. Create one to query the instance from an MCP client.",
      revoke: {
        trigger: "Revoke",
        title: "Revoke “{name}”?",
        description: "Clients using this token stop working at once. This cannot be undone.",
        confirm: "Revoke",
        cancel: "Cancel",
      },
    },
    create: {
      title: "Create token",
      name: { label: "Name", help: "To recognise where it is used. 1 to 60 characters." },
      personalData: {
        label: "Include personal data",
        warning:
          "With this ticked, conversation text and contact fields leave the instance for your MCP client and, through it, for the provider of the model that client uses.",
      },
      expiry: { label: "Expiry", none: "No expiry", days: "{days} days" },
      submit: "Create token",
      submitting: "Creating…",
      limit: "There are already 10 active tokens, the maximum. Revoke one to create another.",
    },
    created: {
      title: "Token “{name}” created",
      open: "See the new token",
      close: "Close",
      once: "Copy it now: it is shown only this once, because BubbleChat stores nothing but its hash.",
      personalData: "This token returns personal data: conversations and contacts can reach the model provider of your MCP client.",
      token: "Token",
      endpoint: "MCP server URL",
      copy: "Copy",
      copied: "Copied",
      copyWhat: { token: "the token", endpoint: "the URL", example: "the {label} example" },
    },
    connect: {
      title: "How to connect",
      url: "MCP server URL",
      scope: { label: "Scope", text: "Read-only: no token can change anything in the instance." },
      limit: { label: "Limit", text: "60 requests per minute per token." },
      lifetime: {
        label: "Password and reset-admin",
        text: "Changing the password or running reset-admin does not revoke tokens: revoke them here.",
      },
    },
  },
  brand: {
    subtitle: "The instance's brand",
    title: "Brand",
    panelName: "Panel name",
    panelNameHelp: "Shown in the sidebar, on the sign-in page and in the browser tab. Empty: BubbleChat.",
    accent: "Accent colour",
    accentHelp: "As #RRGGBB. Empty: the default accent.",
    accentWarning: "This accent looks like the error red: primary buttons and errors will be confused. Choose another hue if you can.",
  },
  sample: {
    nameInvalid: "Enter a name of 1 to 60 characters.",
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
