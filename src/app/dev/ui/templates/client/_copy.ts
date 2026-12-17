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
/** The Alerts tab's states: no key, the key just created (shown once), active, revoked. */
export const ALERTS_STATES = ["alerts-none", "alerts-created", "alerts-active", "alerts-revoked"] as const;
export type AlertsState = (typeof ALERTS_STATES)[number];
/** The API tab's states: no key, the key just created (shown once), active, revoked. */
export const INGEST_STATES = ["ingest-none", "ingest-created", "ingest-active", "ingest-revoked"] as const;
export type IngestState = (typeof INGEST_STATES)[number];
export type ClientState =
  | "default"
  | "bots"
  | "archived"
  | "created"
  | "empty-users"
  | (typeof OPENROUTER_STATES)[number]
  | SpendState
  | AlertsState
  | IngestState;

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
    "alerts-none": "Alertas · sin clave",
    "alerts-created": "Alertas · clave recién creada",
    "alerts-active": "Alertas · clave activa",
    "alerts-revoked": "Alertas · clave revocada",
    "ingest-none": "API · sin clave",
    "ingest-created": "API · clave recién creada",
    "ingest-active": "API · clave activa",
    "ingest-revoked": "API · clave revocada",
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
    tabs: { users: "Usuarios", bots: "Bots", openrouter: "OpenRouter", spend: "Gasto", alerts: "Alertas", ingest: "API" },
    users: {
      title: "Usuarios",
      columns: { name: "Nombre", email: "Email", status: "Estado", actions: "Acciones" },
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
      copyFailed: "No se ha podido copiar. Selecciona la contraseña y cópiala.",
    },
    bots: {
      title: "Bots",
      columns: { name: "Bot", status: "Estado", appearances: "Apariencias" },
      status: { active: "Activo", paused: "En pausa" },
      empty: "Este cliente aún no tiene bots. Se crean desde Bots y se asignan a un cliente.",
    },
    openrouter: dictionary("es").clients.detail.openrouter,
  },
  spend: dictionary("es").spend,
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
    "alerts-none": "Alerts · no key",
    "alerts-created": "Alerts · key just created",
    "alerts-active": "Alerts · active key",
    "alerts-revoked": "Alerts · revoked key",
    "ingest-none": "API · no key",
    "ingest-created": "API · key just created",
    "ingest-active": "API · active key",
    "ingest-revoked": "API · revoked key",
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
    tabs: { users: "Users", bots: "Bots", openrouter: "OpenRouter", spend: "Spend", alerts: "Alerts", ingest: "API" },
    users: {
      title: "Users",
      columns: { name: "Name", email: "Email", status: "Status", actions: "Actions" },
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
      copyFailed: "Could not copy. Select the password and copy it.",
    },
    bots: {
      title: "Bots",
      columns: { name: "Bot", status: "Status", appearances: "Appearances" },
      status: { active: "Active", paused: "Paused" },
      empty: "This client has no bots yet. They are created from Bots and assigned to a client.",
    },
    openrouter: dictionary("en").clients.detail.openrouter,
  },
  spend: dictionary("en").spend,
  subtitle: "Created on 12 March 2026 · 3 users · 1 bot",
  emptySubtitle: "Created today · no users · no bots",
  meta: {
    users: (n) => (n === 1 ? "1 user" : `${n} users`),
    bots: (n) => (n === 1 ? "1 bot" : `${n} bots`),
  },
};

export const copy: Record<Lang, ClientCopy> = { es, en };
