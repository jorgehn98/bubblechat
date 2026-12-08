// Texts of the client detail template page (es/en). Gallery only.
import type { ClientDetailTexts } from "@/ui/templates/client/ClientDetailTemplate";

import type { Lang } from "../../_copy";

export type ClientState = "default" | "bots" | "archived" | "created" | "empty-users";

type ClientCopy = {
  statesLabel: string;
  states: Record<ClientState, string>;
  texts: ClientDetailTexts;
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
  },
  texts: {
    status: { active: "Activo", archived: "Archivado" },
    rename: "Renombrar",
    archive: {
      trigger: "Archivar cliente",
      title: (name) => `¿Archivar ${name}?`,
      description:
        "Sus usuarios no podrán entrar y sus bots dejarán de responder en las webs. Las conversaciones se conservan y puedes restaurarlo cuando quieras.",
      confirm: "Archivar",
    },
    cancel: "Cancelar",
    archived:
      "Cliente archivado: sus usuarios no pueden entrar y sus bots muestran el aviso de cliente archivado en lugar del chat.",
    restore: "Restaurar",
    sectionsLabel: "Secciones del cliente",
    tabs: { users: "Usuarios", bots: "Bots" },
    users: {
      title: "Usuarios",
      columns: { name: "Nombre", email: "Email", status: "Estado", lastAccess: "Último acceso", actions: "Acciones" },
      status: { temporary: "Contraseña temporal", active: "Activo", disabled: "Desactivado" },
      never: "Nunca ha entrado",
      resetPassword: {
        trigger: "Asignar contraseña temporal",
        title: (name) => `¿Asignar una contraseña temporal a ${name}?`,
        description: "Su contraseña actual dejará de valer. Verás la temporal una sola vez y tendrá que cambiarla al entrar.",
        confirm: "Asignar",
      },
      deactivate: {
        trigger: "Desactivar",
        title: (name) => `¿Desactivar a ${name}?`,
        description: "No podrá entrar en el panel. Sus datos y las conversaciones se conservan.",
        confirm: "Desactivar",
      },
      empty: "Este cliente aún no tiene usuarios. Crea el primero: entrará con una contraseña temporal.",
      emptyAction: "Crear el primer usuario",
    },
    newUser: {
      title: "Nuevo usuario",
      email: "Email",
      name: "Nombre",
      password: "Contraseña temporal",
      passwordHelp: "Se muestra una sola vez. Tendrá que cambiarla al entrar.",
      submit: "Crear usuario",
      submitting: "Creando…",
    },
    oneTime: {
      intro: (email) => `Usuario creado. Contraseña temporal de ${email}:`,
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
  },
  texts: {
    status: { active: "Active", archived: "Archived" },
    rename: "Rename",
    archive: {
      trigger: "Archive client",
      title: (name) => `Archive ${name}?`,
      description:
        "Its users will not be able to sign in and its bots will stop answering on the sites. Conversations are kept and you can restore it at any time.",
      confirm: "Archive",
    },
    cancel: "Cancel",
    archived: "Archived client: its users cannot sign in and its bots show the archived-client notice instead of the chat.",
    restore: "Restore",
    sectionsLabel: "Client sections",
    tabs: { users: "Users", bots: "Bots" },
    users: {
      title: "Users",
      columns: { name: "Name", email: "Email", status: "Status", lastAccess: "Last access", actions: "Actions" },
      status: { temporary: "Temporary password", active: "Active", disabled: "Deactivated" },
      never: "Never signed in",
      resetPassword: {
        trigger: "Assign temporary password",
        title: (name) => `Assign a temporary password to ${name}?`,
        description: "Their current password will stop working. You will see the temporary one once and they will have to change it when they sign in.",
        confirm: "Assign",
      },
      deactivate: {
        trigger: "Deactivate",
        title: (name) => `Deactivate ${name}?`,
        description: "They will not be able to sign in to the panel. Their data and conversations are kept.",
        confirm: "Deactivate",
      },
      empty: "This client has no users yet. Create the first one: they will sign in with a temporary password.",
      emptyAction: "Create the first user",
    },
    newUser: {
      title: "New user",
      email: "Email",
      name: "Name",
      password: "Temporary password",
      passwordHelp: "Shown only once. They will have to change it when they sign in.",
      submit: "Create user",
      submitting: "Creating…",
    },
    oneTime: {
      intro: (email) => `User created. Temporary password for ${email}:`,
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
  },
  subtitle: "Created on 12 March 2026 · 3 users · 1 bot",
  emptySubtitle: "Created today · no users · no bots",
  meta: {
    users: (n) => (n === 1 ? "1 user" : `${n} users`),
    bots: (n) => (n === 1 ? "1 bot" : `${n} bots`),
  },
};

export const copy: Record<Lang, ClientCopy> = { es, en };
