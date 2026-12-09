import type { AgentPanelTexts } from "@/ui/templates/bot/AgentPanel";
import type { BotDetailTexts } from "@/ui/templates/bot/BotDetailTemplate";

import type { Lang } from "../../_copy";
import { listTextsEn, listTextsEs } from "../conversations/_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    admin: "Admin",
    agent: "Admin · Agente",
    client: "Cliente",
    paused: "En pausa",
    many: "Seis apariencias",
    "spend-none": "Ajustes · sin tope",
    "spend-ok": "Ajustes · dentro del tope",
    "spend-near": "Ajustes · cerca del tope",
    "spend-reached": "Ajustes · límite alcanzado",
    "spend-pending": "Ajustes · llamadas sin coste",
  },
  subtitle: "Asistente de Lumbre Norte en 3 webs",
  finding: {
    label: "Lo que pide atención esta semana",
    text: "2 preguntas sin respuesta esta semana: huecos rectangulares de más de 600 mm y envíos a Canarias.",
    action: "Ver las 2 conversaciones",
  },
  pausedFinding: {
    label: "Faro está en pausa",
    text: "El widget muestra el mensaje de pausa en las 3 webs desde ayer a las 19:40.",
    action: "Reactivar el bot",
  },
  kpis: [
    { label: "Conversaciones", delta: "+3 frente a los 7 días anteriores (11)" },
    { label: "Resueltas por Faro", delta: "De las 14 conversaciones" },
    { label: "Preguntas sin respuesta", delta: "Esperan una respuesta" },
    { label: "Llamadas a herramientas", delta: "1 con error (registrar_contacto)" },
  ],
  texts: {
    status: { active: "Activo", paused: "En pausa" },
    appearancesLabel: "Apariencias del bot",
    in30d: "conversaciones en 30 días",
    tabsLabel: "Secciones del bot",
    tabs: {
      summary: "Resumen",
      agent: "Agente",
      settings: "Ajustes",
      appearances: "Apariencias",
      conversations: "Conversaciones",
      knowledge: "Conocimiento",
      contacts: "Contactos",
    },
    kpis: { title: "Últimos 7 días", meta: "del 2 al 8 de diciembre" },
    recent: {
      title: "Conversaciones recientes",
      meta: "5 de 14",
      all: "Ver las 14 conversaciones",
      empty: "Todavía no hay conversaciones. Aparecerán aquí en cuanto alguien escriba en el chat de una de las webs.",
      error: "No se pudieron cargar las conversaciones. Inténtalo de nuevo en un momento.",
      retry: "Reintentar",
    },
    appearances: { title: "Apariencias", meta: "3 webs", add: "Nueva apariencia" },
    conversation: listTextsEs,
  } satisfies BotDetailTexts,
  agent: {
    title: "Agente",
    meta: "Solo lo cambia el admin",
    prompt: {
      label: "Prompt de sistema",
      help: "Puedes usar {{brand_name}} (la marca de la apariencia) y {{language}} (el idioma del visitante). Siempre se añade la regla de no decir que es humano.",
    },
    model: {
      label: "Modelo",
      help: "Id del modelo de OpenRouter que responde primero, con la forma proveedor/modelo (por ejemplo deepseek/deepseek-v4.1-flash-1017). Pégalo aquí: el cambio se aplica desde el siguiente mensaje del widget.",
      link: "Ver los modelos en OpenRouter",
      newTab: "(se abre en una pestaña nueva)",
    },
    fallback: {
      label: "Modelos de respaldo",
      help: "Ids de OpenRouter, hasta tres. Se prueban en este orden si el principal falla o no responde; deja vacíos los que no uses.",
      slot: "Respaldo",
    },
    zdr: {
      label: "Retención cero (ZDR)",
      description: "Solo proveedores que no guardan ni los mensajes ni las respuestas. Puede dejar fuera algunos modelos.",
    },
    policy:
      "Política de datos de los proveedores: por defecto, solo proveedores que no guardan ni entrenan con los datos (data_collection: deny).",
    save: "Guardar",
    saving: "Guardando…",
    state: {
      title: "Estado",
      active: "Faro responde en sus 3 webs.",
      paused: "Faro está en pausa: el widget muestra el mensaje de pausa en sus 3 webs.",
      pause: "Pausar el bot",
      pauseTitle: "¿Pausar a Faro?",
      pauseDescription:
        "El widget dejará de responder en lumbrenorte.example, claraluz.example y contrataluz.example y mostrará el mensaje de pausa. Puedes reactivarlo cuando quieras.",
      pauseConfirm: "Pausar",
      cancel: "Cancelar",
      resume: "Reactivar el bot",
    },
    status: { active: "Activo", paused: "En pausa" },
    tools: {
      title: "Herramientas integradas",
      meta: "En su pantalla",
      names: { knowledge: "Conocimiento", catalogue: "Catálogo", leads: "Contactos" },
      states: { active: "Activa", off: "Desactivada", empty: "Sin contenido" },
    },
  } satisfies AgentPanelTexts,
  toolReasons: {
    knowledge: "4 documentos listos: Faro los consulta antes de responder.",
    catalogue: "Activada, pero el catálogo no tiene filas todavía: importa un CSV.",
    leads: "El formulario de contacto está desactivado: Faro no pide datos.",
  },
};

const en: typeof es = {
  states: {
    label: "Template states",
    admin: "Admin",
    agent: "Admin · Agent",
    client: "Client",
    paused: "Paused",
    many: "Six appearances",
    "spend-none": "Settings · no cap",
    "spend-ok": "Settings · within the cap",
    "spend-near": "Settings · near the cap",
    "spend-reached": "Settings · limit reached",
    "spend-pending": "Settings · calls without a cost",
  },
  subtitle: "Lumbre Norte's assistant on 3 sites",
  finding: {
    label: "What needs attention this week",
    text: "2 unanswered questions this week: rectangular cut-outs over 600 mm and shipping to the Canary Islands.",
    action: "See the 2 conversations",
  },
  pausedFinding: {
    label: "Faro is paused",
    text: "The widget has shown the paused message on all 3 sites since yesterday at 19:40.",
    action: "Resume the bot",
  },
  kpis: [
    { label: "Conversations", delta: "+3 on the previous 7 days (11)" },
    { label: "Resolved by Faro", delta: "Of the 14 conversations" },
    { label: "Unanswered questions", delta: "Waiting for an answer" },
    { label: "Tool calls", delta: "1 failed (registrar_contacto)" },
  ],
  texts: {
    status: { active: "Active", paused: "Paused" },
    appearancesLabel: "Bot appearances",
    in30d: "conversations in 30 days",
    tabsLabel: "Bot sections",
    tabs: {
      summary: "Summary",
      agent: "Agent",
      settings: "Settings",
      appearances: "Appearances",
      conversations: "Conversations",
      knowledge: "Knowledge",
      contacts: "Contacts",
    },
    kpis: { title: "Last 7 days", meta: "2 to 8 December" },
    recent: {
      title: "Recent conversations",
      meta: "5 of 14",
      all: "See all 14 conversations",
      empty: "No conversations yet. They will show up here as soon as someone writes in the chat on one of the sites.",
      error: "The conversations could not be loaded. Try again in a moment.",
      retry: "Retry",
    },
    appearances: { title: "Appearances", meta: "3 sites", add: "New appearance" },
    conversation: listTextsEn,
  },
  agent: {
    title: "Agent",
    meta: "Only the admin changes it",
    prompt: {
      label: "System prompt",
      help: "You can use {{brand_name}} (the appearance's brand) and {{language}} (the visitor's language). The rule of never claiming to be human is always added.",
    },
    model: {
      label: "Model",
      help: "The id of the OpenRouter model that answers first, in the form provider/model (for example deepseek/deepseek-v4.1-flash-1017). Paste it here: the change applies from the widget's next message.",
      link: "Browse the models on OpenRouter",
      newTab: "(opens in a new tab)",
    },
    fallback: {
      label: "Fallback models",
      help: "OpenRouter ids, up to three. Tried in this order if the main model fails or does not answer; leave the ones you do not use empty.",
      slot: "Fallback",
    },
    zdr: {
      label: "Zero data retention (ZDR)",
      description: "Only providers that keep neither the messages nor the answers. It may leave some models out.",
    },
    policy:
      "Provider data policy: by default, only providers that neither keep nor train on the data (data_collection: deny).",
    save: "Save",
    saving: "Saving…",
    state: {
      title: "Status",
      active: "Faro is answering on its 3 sites.",
      paused: "Faro is paused: the widget shows the paused message on its 3 sites.",
      pause: "Pause the bot",
      pauseTitle: "Pause Faro?",
      pauseDescription:
        "The widget will stop answering on lumbrenorte.example, claraluz.example and contrataluz.example and will show the paused message. You can resume it at any time.",
      pauseConfirm: "Pause",
      cancel: "Cancel",
      resume: "Resume the bot",
    },
    status: { active: "Active", paused: "Paused" },
    tools: {
      title: "Built-in tools",
      meta: "On their own screen",
      names: { knowledge: "Knowledge", catalogue: "Catalogue", leads: "Contacts" },
      states: { active: "Active", off: "Off", empty: "No content" },
    },
  },
  toolReasons: {
    knowledge: "4 documents ready: Faro checks them before answering.",
    catalogue: "Switched on, but the catalogue has no rows yet: import a CSV.",
    leads: "The contact form is off: Faro does not ask for details.",
  },
};

export const copy: Record<Lang, typeof es> = { es, en };
