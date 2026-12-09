// Texts of the client detail template page (es/en). Gallery only.
import { dictionary } from "@/platform/i18n";
import type { ClientDetailTexts } from "@/ui/templates/client/ClientDetailTemplate";
import type { SpendTexts } from "@/ui/templates/client/SpendTab";

import type { Lang } from "../../_copy";

/** The OpenRouter tab's states: the account as the core reads it. */
export const OPENROUTER_STATES = ["or-pending", "or-ready", "or-failed", "or-enable-failed", "or-disabled", "or-manual", "or-instance"] as const;
/** The Gasto tab's states (admin only). */
export const SPEND_STATES = [
  "spend",
  "spend-loading",
  "spend-error",
  "spend-closed",
  "spend-provisional",
  "spend-no-source",
  "spend-railway",
  "spend-manual",
  "spend-railway-off",
  "spend-no-fx",
  "spend-empty",
] as const;
export type SpendState = (typeof SPEND_STATES)[number];
export type ClientState =
  | "default"
  | "bots"
  | "archived"
  | "created"
  | "empty-users"
  | (typeof OPENROUTER_STATES)[number]
  | SpendState;

type ClientCopy = {
  statesLabel: string;
  states: Record<ClientState, string>;
  texts: ClientDetailTexts;
  spend: SpendTexts;
  subtitle: string;
  emptySubtitle: string;
  meta: { users: (n: number) => string; bots: (n: number) => string };
};

const es: ClientCopy = {
  statesLabel: "Estados de la plantilla",
  states: {
    default: "Usuarios",
    bots: "Bots",
    archived: "Archivado",
    created: "Usuario creado",
    "empty-users": "Sin usuarios",
    "or-pending": "OpenRouter · pendiente",
    "or-ready": "OpenRouter · lista",
    "or-failed": "OpenRouter · fallida (403)",
    "or-enable-failed": "OpenRouter · no se pudo reactivar",
    "or-disabled": "OpenRouter · desactivada",
    "or-manual": "OpenRouter · clave manual",
    "or-instance": "OpenRouter · clave de instancia",
    spend: "Gasto",
    "spend-loading": "Gasto · cargando",
    "spend-error": "Gasto · error en el bloque",
    "spend-closed": "Gasto · mes cerrado",
    "spend-provisional": "Gasto · mes provisional",
    "spend-no-source": "Gasto · sin fuente",
    "spend-railway": "Gasto · Railway, servicios sueltos",
    "spend-manual": "Gasto · importe manual",
    "spend-railway-off": "Gasto · Railway desconectado",
    "spend-no-fx": "Gasto · sin tipo de cambio",
    "spend-empty": "Gasto · cliente nuevo",
  },
  texts: {
    status: { active: "Activo", archived: "Archivado" },
    rename: "Renombrar",
    archive: {
      trigger: "Archivar cliente",
      title: "¿Archivar {name}?",
      description:
        "Sus usuarios no podrán entrar y sus bots dejarán de responder en las webs. Las conversaciones se conservan y puedes restaurarlo cuando quieras.",
      confirm: "Archivar",
    },
    cancel: "Cancelar",
    archived:
      "Cliente archivado: sus usuarios no pueden entrar y sus bots muestran el aviso de cliente archivado en lugar del chat.",
    restore: "Restaurar",
    sectionsLabel: "Secciones del cliente",
    tabs: { users: "Usuarios", bots: "Bots", openrouter: "OpenRouter" },
    users: {
      title: "Usuarios",
      columns: { name: "Nombre", email: "Email", status: "Estado", lastAccess: "Último acceso", actions: "Acciones" },
      status: { temporary: "Contraseña temporal", active: "Activo", disabled: "Desactivado" },
      never: "Nunca ha entrado",
      resetPassword: {
        trigger: "Asignar contraseña temporal",
        title: "¿Asignar una contraseña temporal a {name}?",
        description: "Su contraseña actual dejará de valer. Verás la temporal una sola vez y tendrá que cambiarla al entrar.",
        confirm: "Asignar",
      },
      deactivate: {
        trigger: "Desactivar",
        title: "¿Desactivar a {name}?",
        description: "No podrá entrar en el panel. Sus datos y las conversaciones se conservan.",
        confirm: "Desactivar",
      },
      activate: "Activar",
      empty: "Este cliente aún no tiene usuarios. Crea el primero: entrará con una contraseña temporal.",
      emptyAction: "Crear el primer usuario",
    },
    newUser: {
      title: "Nuevo usuario",
      email: "Email",
      name: "Nombre",
      passwordHelp: "La contraseña temporal se genera al crearlo y se muestra una sola vez. Tendrá que cambiarla al entrar.",
      submit: "Crear usuario",
      submitting: "Creando…",
    },
    oneTime: {
      intro: "Usuario creado. Contraseña temporal de {email}:",
      once: "Cópiala ahora: no se volverá a mostrar.",
      copy: "Copiar",
      copied: "Copiada",
    },
    bots: {
      title: "Bots",
      columns: { name: "Bot", status: "Estado", appearances: "Apariencias" },
      status: { active: "Activo", paused: "En pausa" },
      empty: "Este cliente aún no tiene bots. Se crean desde Bots y se asignan a un cliente.",
    },
    openrouter: dictionary("es").clients.detail.openrouter,
  },
  spend: {
    tab: "Gasto",
    month: { label: "Mes", submit: "Ver" },
    breakdown: {
      title: "Gasto de {month}",
      columns: { concept: "Concepto", amount: "Importe" },
      lines: { fee: "Cuota", infra: "Infraestructura", ai: "IA a coste", commission: "Comisión de OpenRouter", margin: "Margen" },
      totalToDate: "Total hasta hoy",
      totalMonth: "Total del mes",
      forecast: "Previsión a fin de mes",
      forecastNote: "Estimación de consumo, no es una factura.",
      status: { open: "En curso", provisional: "Provisional", closed: "Cerrado" },
      closedOn: "Cerrado el {date} · revisión {revision}",
      provisionalNote: "Provisional: se calcula en vivo hasta que el cierre del día 3 guarde el mes.",
      missing: "Sin dato",
      notes: {
        defaultFee: "Valor por defecto de la instancia",
        commission: "{rate} sobre la IA",
        margin: "{rate} sobre infraestructura, IA y comisión",
        estimatedDays: { one: "Incluye {count} día sin cuadrar (estimación)", other: "Incluye {count} días sin cuadrar (estimación)" },
        instanceKey: "Clave de instancia: siempre estimación",
        noInfraSource: "Sin fuente de infraestructura: no es un 0",
        noFx: "Sin tipo de cambio",
      },
      freshness: {
        openrouter: { read: "OpenRouter cuadrado hasta el {when}", none: "OpenRouter: sin cuadrar todavía" },
        railway: { read: "Railway leído {when}", none: "Railway: sin lectura" },
        fx: { read: "BCE: tipo del {when}", none: "BCE: sin tipo guardado" },
      },
      error: { text: "No se pudo calcular el gasto de {month}.", retry: "Reintentar" },
    },
    splits: {
      byBot: {
        title: "IA a coste por bot",
        name: "Bot",
        amount: "Importe",
        total: "Total IA",
        unattributed: "Sin atribuir",
        empty: "Aparecerá con la primera conversación de sus bots este mes.",
        missing: "Sin dato",
        unavailable: "Se mostrará cuando el desglose del mes se calcule.",
      },
      byModel: {
        title: "IA a coste por modelo",
        name: "Modelo",
        amount: "Importe",
        total: "Total IA",
        unattributed: "Sin atribuir",
        empty: "Aparecerá con la primera conversación de sus bots este mes.",
        missing: "Sin dato",
        unavailable: "Se mostrará cuando el desglose del mes se calcule.",
      },
      byPurpose: {
        title: "IA a coste por finalidad",
        name: "Finalidad",
        amount: "Importe",
        total: "Total IA",
        unattributed: "Sin atribuir",
        empty: "Aparecerá con la primera conversación de sus bots este mes.",
        missing: "Sin dato",
        unavailable: "Se mostrará cuando el desglose del mes se calcule.",
      },
    },
    months: {
      title: "Meses cerrados",
      rule: "Un mes se cierra el día 3 del siguiente",
      columns: { month: "Mes", total: "Total", closedAt: "Cerrado el", revision: "Revisión", actions: "Acciones" },
      provisional: "Provisional",
      empty: "Aún no hay meses cerrados. El primero se guarda el día 3 del mes siguiente.",
      reclose: {
        trigger: "Recalcular",
        title: "¿Recalcular {month}?",
        description:
          "Añade una revisión nueva con los datos de hoy, por ejemplo tras un cuadre tardío o un precio corregido. Las revisiones anteriores se conservan. Hazlo antes de que el día más antiguo del mes salga de los 30 días que guarda OpenRouter.",
        confirm: "Recalcular",
      },
      cancel: "Cancelar",
      missing: "Sin dato",
    },
    unavailable: "No disponible mientras falle el desglose del mes.",
    pricing: {
      title: "Precio del cliente",
      fee: "Cuota mensual ({currency})",
      margin: "Margen (%)",
      usesDefault: "Vacío: usa el valor por defecto de la instancia ({value}).",
      ownValue: "Vacíalo para usar el valor por defecto de la instancia ({value}).",
      note: "Un cambio de cuota o de margen se aplica al mes entero hasta su cierre.",
      submit: "Guardar precio",
      submitting: "Guardando…",
    },
    source: {
      title: "Fuente de infraestructura",
      kind: {
        label: "Fuente",
        none: "Ninguna",
        railway: "Railway",
        manual: "Importe manual",
        help: "Solo cuenta la fuente elegida. Sin fuente, la infraestructura se marca «sin fuente» en lugar de contar 0.",
      },
      railway: {
        title: "Railway",
        help: "Elige todo el proyecto o servicios sueltos. Un servicio solo puede cobrarse a un cliente.",
        refreshed: "Lista actualizada {when}",
        wholeProject: "Todo el proyecto",
        heldBy: "Ya vinculado a {clients}",
        heldByService: "No se puede vincular entero: un servicio es de {clients}",
        noProjects: "No hay proyectos en la lista. Actualízala en Ajustes · Railway.",
        disconnected: "Railway no está conectado. Conéctalo en Ajustes para elegir proyectos; mientras tanto puedes usar un importe manual.",
        openSettings: "Ajustes · Railway",
        failed: "La última sincronización con Railway falló: se usa la última lista guardada.",
      },
      manual: {
        title: "Importe manual",
        help: "Un importe fijo al mes que cuenta entero, como la cuota. Se convierte con el tipo del último día del mes si su moneda no es la de la instancia.",
        amount: "Importe mensual",
        currency: "Moneda",
      },
      submit: "Guardar fuente",
      submitting: "Guardando…",
    },
  },
  subtitle: "Alta el 12 de marzo de 2026 · 3 usuarios · 1 bot",
  emptySubtitle: "Alta hoy · sin usuarios · sin bots",
  meta: {
    users: (n) => (n === 1 ? "1 usuario" : `${n} usuarios`),
    bots: (n) => (n === 1 ? "1 bot" : `${n} bots`),
  },
};

const en: ClientCopy = {
  statesLabel: "Template states",
  states: {
    default: "Users",
    bots: "Bots",
    archived: "Archived",
    created: "User created",
    "empty-users": "No users",
    "or-pending": "OpenRouter · pending",
    "or-ready": "OpenRouter · ready",
    "or-failed": "OpenRouter · failed (403)",
    "or-enable-failed": "OpenRouter · could not switch on",
    "or-disabled": "OpenRouter · disabled",
    "or-manual": "OpenRouter · pasted key",
    "or-instance": "OpenRouter · instance key",
    spend: "Spend",
    "spend-loading": "Spend · loading",
    "spend-error": "Spend · block error",
    "spend-closed": "Spend · closed month",
    "spend-provisional": "Spend · provisional month",
    "spend-no-source": "Spend · no source",
    "spend-railway": "Spend · Railway, single services",
    "spend-manual": "Spend · manual amount",
    "spend-railway-off": "Spend · Railway disconnected",
    "spend-no-fx": "Spend · no exchange rate",
    "spend-empty": "Spend · new client",
  },
  texts: {
    status: { active: "Active", archived: "Archived" },
    rename: "Rename",
    archive: {
      trigger: "Archive client",
      title: "Archive {name}?",
      description:
        "Its users will not be able to sign in and its bots will stop answering on the sites. Conversations are kept and you can restore it at any time.",
      confirm: "Archive",
    },
    cancel: "Cancel",
    archived: "Archived client: its users cannot sign in and its bots show the archived-client notice instead of the chat.",
    restore: "Restore",
    sectionsLabel: "Client sections",
    tabs: { users: "Users", bots: "Bots", openrouter: "OpenRouter" },
    users: {
      title: "Users",
      columns: { name: "Name", email: "Email", status: "Status", lastAccess: "Last access", actions: "Actions" },
      status: { temporary: "Temporary password", active: "Active", disabled: "Deactivated" },
      never: "Never signed in",
      resetPassword: {
        trigger: "Assign temporary password",
        title: "Assign a temporary password to {name}?",
        description: "Their current password will stop working. You will see the temporary one once and they will have to change it when they sign in.",
        confirm: "Assign",
      },
      deactivate: {
        trigger: "Deactivate",
        title: "Deactivate {name}?",
        description: "They will not be able to sign in to the panel. Their data and conversations are kept.",
        confirm: "Deactivate",
      },
      activate: "Activate",
      empty: "This client has no users yet. Create the first one: they will sign in with a temporary password.",
      emptyAction: "Create the first user",
    },
    newUser: {
      title: "New user",
      email: "Email",
      name: "Name",
      passwordHelp: "The temporary password is generated on creation and shown only once. They will have to change it when they sign in.",
      submit: "Create user",
      submitting: "Creating…",
    },
    oneTime: {
      intro: "User created. Temporary password for {email}:",
      once: "Copy it now: it will not be shown again.",
      copy: "Copy",
      copied: "Copied",
    },
    bots: {
      title: "Bots",
      columns: { name: "Bot", status: "Status", appearances: "Appearances" },
      status: { active: "Active", paused: "Paused" },
      empty: "This client has no bots yet. They are created from Bots and assigned to a client.",
    },
    openrouter: dictionary("en").clients.detail.openrouter,
  },
  spend: {
    tab: "Spend",
    month: { label: "Month", submit: "Show" },
    breakdown: {
      title: "Spend for {month}",
      columns: { concept: "Item", amount: "Amount" },
      lines: { fee: "Fee", infra: "Infrastructure", ai: "AI at cost", commission: "OpenRouter fee", margin: "Margin" },
      totalToDate: "Total to date",
      totalMonth: "Month total",
      forecast: "End-of-month forecast",
      forecastNote: "Usage estimate, not an invoice.",
      status: { open: "In progress", provisional: "Provisional", closed: "Closed" },
      closedOn: "Closed on {date} · revision {revision}",
      provisionalNote: "Provisional: computed live until the close on day 3 saves the month.",
      missing: "No data",
      notes: {
        defaultFee: "Instance default",
        commission: "{rate} on AI",
        margin: "{rate} on infrastructure, AI and fee",
        estimatedDays: { one: "Includes {count} unreconciled day (estimate)", other: "Includes {count} unreconciled days (estimate)" },
        instanceKey: "Instance key: always an estimate",
        noInfraSource: "No infrastructure source: this is not a 0",
        noFx: "No exchange rate",
      },
      freshness: {
        openrouter: { read: "OpenRouter reconciled up to {when}", none: "OpenRouter: not reconciled yet" },
        railway: { read: "Railway read {when}", none: "Railway: never read" },
        fx: { read: "ECB: rate of {when}", none: "ECB: no rate saved" },
      },
      error: { text: "Could not compute the spend for {month}.", retry: "Retry" },
    },
    splits: {
      byBot: {
        title: "AI at cost by bot",
        name: "Bot",
        amount: "Amount",
        total: "AI total",
        unattributed: "Unattributed",
        empty: "It fills up with the first conversation of its bots this month.",
        missing: "No data",
        unavailable: "It shows once the month's breakdown is computed.",
      },
      byModel: {
        title: "AI at cost by model",
        name: "Model",
        amount: "Amount",
        total: "AI total",
        unattributed: "Unattributed",
        empty: "It fills up with the first conversation of its bots this month.",
        missing: "No data",
        unavailable: "It shows once the month's breakdown is computed.",
      },
      byPurpose: {
        title: "AI at cost by purpose",
        name: "Purpose",
        amount: "Amount",
        total: "AI total",
        unattributed: "Unattributed",
        empty: "It fills up with the first conversation of its bots this month.",
        missing: "No data",
        unavailable: "It shows once the month's breakdown is computed.",
      },
    },
    months: {
      title: "Closed months",
      rule: "A month closes on day 3 of the next one",
      columns: { month: "Month", total: "Total", closedAt: "Closed on", revision: "Revision", actions: "Actions" },
      provisional: "Provisional",
      empty: "No closed months yet. The first one is saved on day 3 of the next month.",
      reclose: {
        trigger: "Recompute",
        title: "Recompute {month}?",
        description:
          "Adds a new revision with today's data, for example after a late reconciliation or a corrected price. Earlier revisions are kept. Do it before the oldest day of the month falls out of the 30 days OpenRouter keeps.",
        confirm: "Recompute",
      },
      cancel: "Cancel",
      missing: "No data",
    },
    unavailable: "Not available while the month's breakdown fails.",
    pricing: {
      title: "Client price",
      fee: "Monthly fee ({currency})",
      margin: "Margin (%)",
      usesDefault: "Empty: uses the instance default ({value}).",
      ownValue: "Clear it to use the instance default ({value}).",
      note: "A change of fee or margin applies to the whole month until it closes.",
      submit: "Save price",
      submitting: "Saving…",
    },
    source: {
      title: "Infrastructure source",
      kind: {
        label: "Source",
        none: "None",
        railway: "Railway",
        manual: "Manual amount",
        help: "Only the chosen source counts. With no source, infrastructure is marked “no source” instead of counting 0.",
      },
      railway: {
        title: "Railway",
        help: "Choose the whole project or single services. A service can be billed to one client only.",
        refreshed: "List refreshed {when}",
        wholeProject: "Whole project",
        heldBy: "Already linked to {clients}",
        heldByService: "Cannot be linked whole: a service belongs to {clients}",
        noProjects: "There are no projects in the list. Refresh it in Settings · Railway.",
        disconnected: "Railway is not connected. Connect it in Settings to choose projects; meanwhile you can use a manual amount.",
        openSettings: "Settings · Railway",
        failed: "The last sync with Railway failed: the last saved list is used.",
      },
      manual: {
        title: "Manual amount",
        help: "A fixed monthly amount that counts whole, like the fee. It is converted with the rate of the month's last day if its currency is not the instance's.",
        amount: "Monthly amount",
        currency: "Currency",
      },
      submit: "Save source",
      submitting: "Saving…",
    },
  },
  subtitle: "Created on 12 March 2026 · 3 users · 1 bot",
  emptySubtitle: "Created today · no users · no bots",
  meta: {
    users: (n) => (n === 1 ? "1 user" : `${n} users`),
    bots: (n) => (n === 1 ? "1 bot" : `${n} bots`),
  },
};

export const copy: Record<Lang, ClientCopy> = { es, en };
