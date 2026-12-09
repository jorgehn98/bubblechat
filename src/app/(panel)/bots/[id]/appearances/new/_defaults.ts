import type { AppearanceLocaleTexts } from "@/ui/templates/appearance/AppearanceEditorTemplate";

/**
 * What the new-appearance editor shows in each widget language. These are the texts the
 * appearances core starts every appearance with (its `defaultTexts`, which it does not export):
 * the create action lays the posted texts over the core's, so the two only need to agree for
 * an admin who changes nothing to end up with the same texts either way.
 * They are widget content in the visitor's language, not panel texts, so they are not in the i18n dictionary.
 */
export const defaultTexts: Record<string, AppearanceLocaleTexts> = {
  es: {
    welcome: "Hola, ¿en qué puedo ayudarte?",
    buttons: [],
    aiNotice: "Estás hablando con un asistente de inteligencia artificial, no con una persona.",
    privacy:
      "Tus mensajes se envían a un servicio de inteligencia artificial para generar la respuesta y se guardan para poder continuar la conversación. No compartas datos sensibles.",
    contactNotice: "Si nos dejas tus datos de contacto, los usaremos solo para responder a tu consulta.",
    statusPaused: "El asistente está en pausa en este momento. Inténtalo más tarde.",
    statusUnavailable: "El asistente no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.",
    statusLimit: "El asistente ha alcanzado su límite de uso por ahora. Inténtalo más tarde.",
    privacyUrl: "",
    legalUrl: "",
  },
  en: {
    welcome: "Hi, how can I help you?",
    buttons: [],
    aiNotice: "You are talking to an artificial intelligence assistant, not to a person.",
    privacy:
      "Your messages are sent to an artificial intelligence service to generate the answer, and they are stored so the conversation can continue. Please do not share sensitive data.",
    contactNotice: "If you leave us your contact details, we will use them only to answer your request.",
    statusPaused: "The assistant is paused right now. Please try again later.",
    statusUnavailable: "The assistant is not available right now. Please try again in a few minutes.",
    statusLimit: "The assistant has reached its usage limit for now. Please try again later.",
    privacyUrl: "",
    legalUrl: "",
  },
};
