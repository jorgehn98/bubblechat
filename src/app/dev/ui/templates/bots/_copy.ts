import type { BotsListTexts } from "@/ui/templates/bots/BotsListTemplate";

import type { Lang } from "../../_copy";

const es = {
  states: { label: "Estados de la plantilla", admin: "Admin", client: "Cliente", empty: "Vacía", loading: "Cargando" },
  admin: {
    title: "Bots",
    subtitle: "7 bots de 4 clientes",
    listTitle: "Todos los bots",
    listMeta: "7 bots",
    newBot: "Nuevo bot",
    columns: {
      bot: "Bot",
      client: "Cliente",
      status: "Estado",
      model: "Modelo",
      appearances: "Apariencias",
      conversations30d: "Conversaciones (30 días)",
    },
    status: { active: "Activo", paused: "En pausa" },
    cap: { near: "Cerca del tope", reached: "Límite alcanzado" },
    missing: "Sin dato",
    empty: "Todavía no hay bots. Crea el primero para un cliente y aparecerá aquí con sus apariencias.",
  } satisfies BotsListTexts,
  client: {
    subtitle: "Los asistentes de Ciclos Alameda",
    listTitle: "Tus bots",
    listMeta: "1 bot",
    empty: "Tu agencia aún no ha creado ningún bot. Cuando lo haga, lo verás aquí.",
  },
};

const en: typeof es = {
  states: { label: "Template states", admin: "Admin", client: "Client", empty: "Empty", loading: "Loading" },
  admin: {
    title: "Bots",
    subtitle: "7 bots across 4 clients",
    listTitle: "All bots",
    listMeta: "7 bots",
    newBot: "New bot",
    columns: {
      bot: "Bot",
      client: "Client",
      status: "Status",
      model: "Model",
      appearances: "Appearances",
      conversations30d: "Conversations (30 days)",
    },
    status: { active: "Active", paused: "Paused" },
    cap: { near: "Near the cap", reached: "Limit reached" },
    missing: "No data",
    empty: "There are no bots yet. Create the first one for a client and it will show up here with its appearances.",
  },
  client: {
    subtitle: "Ciclos Alameda's assistants",
    listTitle: "Your bots",
    listMeta: "1 bot",
    empty: "Your agency has not created a bot yet. When it does, you will see it here.",
  },
};

export const copy: Record<Lang, typeof es> = { es, en };
