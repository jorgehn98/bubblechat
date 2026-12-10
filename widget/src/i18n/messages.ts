import type { PublicStatus } from "../api/types";

type InactiveState = Exclude<PublicStatus["state"], "active">;

/** The words for a wait: seconds up to a minute, then rounded minutes. */
const waitFor = (seconds: number, minute: string, minutes: (count: number) => string) => {
  if (seconds <= 60) return `${seconds} s`;
  const count = Math.round(seconds / 60);
  return count === 1 ? minute : minutes(count);
};
const waitEn = (seconds: number) => waitFor(seconds, "about a minute", (count) => `about ${count} minutes`);
const waitEs = (seconds: number) => waitFor(seconds, "un minuto", (count) => `unos ${count} minutos`);

// The widget's own interface texts. Appearance texts come localized in the config.
const en = {
  ai: "AI",
  aiNotice: "You are chatting with an AI assistant.",
  poweredBy: "Powered by",
  close: "Close the chat",
  send: "Send",
  message: "Message",
  content: "Chat content",
  conversation: "Conversation",
  you: "You:",
  assistant: "Assistant:",
  table: "Table",
  newTab: "(opens in a new tab)",
  loading: "Loading…",
  typing: "Typing…",
  retry: "Retry",
  newConversation: "New conversation",
  restarted: "New conversation started.",
  error: "The message could not be sent. Please try again.",
  noAnswer: "The reply could not be produced. Please try again.",
  startError: "The chat could not start. Please try again.",
  incomplete: "Incomplete reply",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "You have sent too many messages. Please wait a moment and try again."
      : `You have sent too many messages. Please try again in ${waitEn(seconds)}.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "No more chats can be opened right now. Please wait a moment and try again."
      : `No more chats can be opened right now. Please try again in ${waitEn(seconds)}.`,
  privacy: "Privacy policy",
  legal: "Legal notice",
  status: {
    paused: "This chat is paused. Please come back later.",
    unavailable: "This chat is not available right now.",
    limit_reached: "This chat has reached its limit for now. Please come back later.",
  } satisfies Record<InactiveState, string>,
};

export type Messages = typeof en;

const es: Messages = {
  ai: "IA",
  aiNotice: "Estás hablando con un asistente de IA.",
  poweredBy: "Funciona con",
  close: "Cerrar el chat",
  send: "Enviar",
  message: "Mensaje",
  content: "Contenido del chat",
  conversation: "Conversación",
  you: "Tú:",
  assistant: "Asistente:",
  table: "Tabla",
  newTab: "(se abre en otra pestaña)",
  loading: "Cargando…",
  typing: "Escribiendo…",
  retry: "Reintentar",
  newConversation: "Nueva conversación",
  restarted: "Nueva conversación iniciada.",
  error: "No se ha podido enviar el mensaje. Inténtalo de nuevo.",
  noAnswer: "No se ha podido obtener la respuesta. Inténtalo de nuevo.",
  startError: "No se ha podido iniciar el chat. Inténtalo de nuevo.",
  incomplete: "Respuesta incompleta",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "Has enviado demasiados mensajes. Espera un momento y vuelve a intentarlo."
      : `Has enviado demasiados mensajes. Vuelve a intentarlo en ${waitEs(seconds)}.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "Ahora mismo no se pueden abrir más chats. Espera un momento y vuelve a intentarlo."
      : `Ahora mismo no se pueden abrir más chats. Vuelve a intentarlo en ${waitEs(seconds)}.`,
  privacy: "Política de privacidad",
  legal: "Aviso legal",
  status: {
    paused: "Este chat está en pausa. Vuelve más tarde.",
    unavailable: "Este chat no está disponible ahora mismo.",
    limit_reached: "Este chat ha llegado a su límite por ahora. Vuelve más tarde.",
  },
};

/** Spanish or English; any other language falls back to English. */
export function messagesFor(language: string): Messages {
  return language.toLowerCase().split("-")[0] === "es" ? es : en;
}

/** The visitor only ever sees the localized message or the interface default, never a reason. */
export function statusMessage(status: PublicStatus, t: Messages): string {
  if (status.message) return status.message;
  return status.state === "active" ? t.status.unavailable : t.status[status.state];
}
