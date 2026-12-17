import type { AppearanceValues } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import { sample } from "../../_sample";

/** The Ciclos Alameda appearance of Faro. Widget texts are content: es and en. */
export const appearance: AppearanceValues = {
  name: "Ciclos Alameda",
  domains: ["ciclosalameda.example", "tienda.ciclosalameda.example"],
  coat: "#6b21a8",
  theme: "light",
  position: "right",
  radius: "md",
  conversationPersistence: false,
  proactive: { enabled: false, trigger: "after_delay", delaySeconds: "10" },
  texts: {
    es: {
      welcome: "Hola, soy Faro. ¿En qué te ayudo?",
      buttons: [
        { label: "Consultar stock", kind: "message", value: "¿Tenéis stock de esta referencia?" },
        { label: "Productos y precios", kind: "message", value: "Quiero ver productos y precios" },
        { label: "Hablar con una persona", kind: "link", value: "https://ciclosalameda.example/contacto" },
      ],
      aiNotice: "Estás hablando con un asistente de IA.",
      privacy: `${sample.client.legal} trata tus mensajes para atender tu consulta. Más información en la política de privacidad.`,
      contactNotice: "Usaremos tu email o teléfono solo para responder a esta consulta.",
      statusPaused: "El asistente está en pausa. Escríbenos a hola@example.com.",
      statusUnavailable: "Ahora no podemos responder. Inténtalo en unos minutos.",
      statusLimit: "Hemos alcanzado el límite de consultas de hoy. Escríbenos a hola@example.com.",
      privacyUrl: "https://ciclosalameda.example/privacidad",
      legalUrl: "https://ciclosalameda.example/aviso-legal",
      launcherLabel: "Abrir el chat de Ciclos Alameda",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    en: {
      welcome: "Hi, I'm Faro. How can I help?",
      buttons: [
        { label: "Check stock", kind: "message", value: "Do you have this item in stock?" },
        { label: "Talk to a person", kind: "link", value: "https://ciclosalameda.example/contact" },
      ],
      aiNotice: "You are chatting with an AI assistant.",
      privacy: `${sample.client.legal} processes your messages to answer your question. More in the privacy policy.`,
      contactNotice: "We will only use your email or phone to answer this question.",
      statusPaused: "The assistant is paused. Write to hola@example.com.",
      statusUnavailable: "We cannot answer right now. Try again in a few minutes.",
      statusLimit: "We have reached today's question limit. Write to hola@example.com.",
      privacyUrl: "https://ciclosalameda.example/privacy",
      legalUrl: "https://ciclosalameda.example/legal",
      launcherLabel: "",
      inputPlaceholder: "Ask about a bike or a repair",
      proactiveMessage: "",
    },
  },
  poweredBy: { mode: "inherit", name: "", url: "" },
};

/** Same-origin sample files; the gallery serves one logo for both. */
export const images = { logo: "/dev/ui/sample-logo.svg", avatar: "/dev/ui/sample-logo.svg" };

export const snippet =
  '<script src="https://chat.example.com/widget.js" data-appearance="ap_7f3k2q" async></script>';
