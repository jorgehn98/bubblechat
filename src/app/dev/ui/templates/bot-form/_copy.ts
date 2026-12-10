import type { BotFormTexts } from "@/ui/templates/bot/BotFormTemplate";

import type { Lang } from "../../_copy";

const es = {
  states: { label: "Estados de la plantilla", default: "Por defecto", error: "Error" },
  clientPlaceholder: "Elige un cliente",
  formError: "No se ha creado el bot: revisa los 3 campos marcados en rojo.",
  errors: {
    name: "El nombre no puede quedar vacío: escribe cómo se llamará el asistente, por ejemplo Mostrador.",
    systemPrompt: "El prompt de sistema no puede quedar vacío: describe qué hace el asistente y cómo responde.",
    fallbackModels: "El modelo de respaldo no puede ser el principal: quita qwen/qwen4-35b-a3b de la lista.",
  },
  texts: {
    back: "Bots",
    title: "Nuevo bot",
    subtitle: "Un bot pertenece a un cliente y atiende en todas sus apariencias",
    formTitle: "Datos del bot",
    name: { label: "Nombre", help: "Solo lo ven las personas del panel." },
    client: { label: "Cliente", help: "No se puede cambiar después.", placeholder: "Elige un cliente" },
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
      description: "Pide a OpenRouter solo endpoints con retención cero; puede dejar fuera algunos modelos. Según OpenRouter, con «Safety Retention» pueden guardar el texto OpenRouter o el proveedor para prevenir abusos, salvo que la cuenta de la clave esté en «ZDR only» (Settings › Privacy): la del operador o, con una clave pegada, la del cliente. Aun así, OpenRouter puede conservar lo que marque como abuso sexual infantil.",
    },
    policy:
      "Política de datos de los proveedores: por defecto, solo proveedores que no recogen los datos (data_collection: deny).",
    submit: "Crear bot",
    submitting: "Creando…",
  } satisfies BotFormTexts,
};

const en: typeof es = {
  states: { label: "Template states", default: "Default", error: "Error" },
  clientPlaceholder: "Choose a client",
  formError: "The bot was not created: check the 3 fields marked in red.",
  errors: {
    name: "The name cannot be empty: write what the assistant will be called, for example Counter.",
    systemPrompt: "The system prompt cannot be empty: describe what the assistant does and how it answers.",
    fallbackModels: "The fallback cannot be the main model: remove qwen/qwen4-35b-a3b from the list.",
  },
  texts: {
    back: "Bots",
    title: "New bot",
    subtitle: "A bot belongs to a client and answers on all of its appearances",
    formTitle: "Bot details",
    name: { label: "Name", help: "Only people in the panel see it." },
    client: { label: "Client", help: "It cannot be changed later.", placeholder: "Choose a client" },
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
      description: "Asks OpenRouter for zero data retention endpoints only; it may rule out some models. According to OpenRouter, with “Safety Retention” OpenRouter or the provider may keep the text to prevent abuse, unless the key's account is set to “ZDR only” (Settings › Privacy): the operator's or, with a pasted key, the client's. Even then, OpenRouter may keep what it flags as child sexual abuse material.",
    },
    policy:
      "Provider data policy: by default, only providers that do not collect the data (data_collection: deny).",
    submit: "Create bot",
    submitting: "Creating…",
  },
};

export const copy: Record<Lang, typeof es> = { es, en };
