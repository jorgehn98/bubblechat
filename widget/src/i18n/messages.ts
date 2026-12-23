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
const waitFr = (seconds: number) => waitFor(seconds, "environ une minute", (count) => `environ ${count} minutes`);
const waitPt = (seconds: number) => waitFor(seconds, "cerca de um minuto", (count) => `cerca de ${count} minutos`);
// Dative after «in»: «in etwa einer Minute».
const waitDe = (seconds: number) => waitFor(seconds, "etwa einer Minute", (count) => `etwa ${count} Minuten`);
const waitIt = (seconds: number) => waitFor(seconds, "circa un minuto", (count) => `circa ${count} minuti`);

// The widget's own interface texts. Appearance texts come localized in the config.
// Same register as the appearances' default texts: «tú» in es, pt, de and it, «vous» in fr.
const en = {
  /** The language's own name, as the language picker lists it. */
  name: "English",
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
  dismissProactive: "Dismiss message",
  restarted: "New conversation started.",
  rememberConversation: "Remember this conversation on this device",
  rememberHint: (days: number) =>
    `The chat stores here only its identifier and expiry (and your language if you pick one) for up to ${days} days from the start of the conversation, so you can continue in another tab or visit. You can turn it off or start a new conversation to forget it.`,
  remembered: "This conversation will be remembered on this device.",
  forgotten: "This conversation will not be remembered on this device.",
  rememberFailed: "This conversation could not be remembered on this device.",
  changeLanguage: "Change language",
  languageError: "The language could not be changed. Please try again.",
  noAnswer: "The reply could not be received. Please try again.",
  noAnswerYet: (seconds: number) => `The reply could not be received. Please try again in ${waitEn(seconds)}.`,
  startError: "The chat could not start. Please try again.",
  incomplete: "Incomplete reply",
  feedbackGroup: "Rate this answer",
  feedbackHelpful: "Helpful answer",
  feedbackNotHelpful: "Not helpful answer",
  feedbackError: "Your rating could not be saved. Please try again.",
  feedbackUnavailable: "This answer can no longer be rated.",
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
  name: "Español",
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
  dismissProactive: "Descartar el mensaje",
  restarted: "Nueva conversación iniciada.",
  rememberConversation: "Recordar esta conversación en este dispositivo",
  rememberHint: (days: number) =>
    `El chat guarda aquí solo su identificador y su caducidad (y tu idioma si lo eliges) hasta ${days} días desde el inicio de la conversación, para que puedas continuar en otra pestaña o visita. Puedes desactivarlo o iniciar una conversación nueva para olvidarla.`,
  remembered: "Esta conversación se recordará en este dispositivo.",
  forgotten: "Esta conversación no se recordará en este dispositivo.",
  rememberFailed: "No se ha podido recordar esta conversación en este dispositivo.",
  changeLanguage: "Cambiar idioma",
  languageError: "No se ha podido cambiar el idioma. Inténtalo de nuevo.",
  noAnswer: "No se ha podido obtener la respuesta. Inténtalo de nuevo.",
  noAnswerYet: (seconds: number) => `No se ha podido obtener la respuesta. Vuelve a intentarlo en ${waitEs(seconds)}.`,
  startError: "No se ha podido iniciar el chat. Inténtalo de nuevo.",
  incomplete: "Respuesta incompleta",
  feedbackGroup: "Valora esta respuesta",
  feedbackHelpful: "Respuesta útil",
  feedbackNotHelpful: "Respuesta no útil",
  feedbackError: "No se ha podido guardar la valoración. Inténtalo de nuevo.",
  feedbackUnavailable: "Esta respuesta ya no se puede valorar.",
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

const fr: Messages = {
  name: "Français",
  ai: "IA",
  aiNotice: "Vous discutez avec un assistant d’IA.",
  poweredBy: "Propulsé par",
  close: "Fermer le chat",
  send: "Envoyer",
  message: "Message",
  content: "Contenu du chat",
  conversation: "Conversation",
  you: "Vous :",
  assistant: "Assistant :",
  table: "Tableau",
  newTab: "(s’ouvre dans un nouvel onglet)",
  loading: "Chargement…",
  typing: "En train d’écrire…",
  retry: "Réessayer",
  newConversation: "Nouvelle conversation",
  dismissProactive: "Fermer le message",
  restarted: "Nouvelle conversation démarrée.",
  rememberConversation: "Se souvenir de cette conversation sur cet appareil",
  rememberHint: (days: number) =>
    `Le chat n’enregistre ici que son identifiant et sa date de fin (et votre langue si vous en choisissez une) pendant ${days} jours au maximum à partir du début de la conversation, pour que vous puissiez continuer dans un autre onglet ou lors d’une autre visite. Vous pouvez désactiver cette option ou démarrer une nouvelle conversation pour l’oublier.`,
  remembered: "Cette conversation sera mémorisée sur cet appareil.",
  forgotten: "Cette conversation ne sera pas mémorisée sur cet appareil.",
  rememberFailed: "Cette conversation n’a pas pu être mémorisée sur cet appareil.",
  changeLanguage: "Changer de langue",
  languageError: "La langue n’a pas pu être changée. Veuillez réessayer.",
  noAnswer: "La réponse n’a pas pu être obtenue. Veuillez réessayer.",
  noAnswerYet: (seconds: number) => `La réponse n’a pas pu être obtenue. Réessayez dans ${waitFr(seconds)}.`,
  startError: "Le chat n’a pas pu démarrer. Veuillez réessayer.",
  incomplete: "Réponse incomplète",
  feedbackGroup: "Évaluer cette réponse",
  feedbackHelpful: "Réponse utile",
  feedbackNotHelpful: "Réponse peu utile",
  feedbackError: "Votre évaluation n’a pas pu être enregistrée. Veuillez réessayer.",
  feedbackUnavailable: "Cette réponse ne peut plus être évaluée.",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "Vous avez envoyé trop de messages. Patientez un instant, puis réessayez."
      : `Vous avez envoyé trop de messages. Réessayez dans ${waitFr(seconds)}.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "Impossible d’ouvrir d’autres chats pour le moment. Patientez un instant, puis réessayez."
      : `Impossible d’ouvrir d’autres chats pour le moment. Réessayez dans ${waitFr(seconds)}.`,
  privacy: "Politique de confidentialité",
  legal: "Mentions légales",
  status: {
    paused: "Ce chat est en pause. Revenez plus tard.",
    unavailable: "Ce chat n’est pas disponible pour le moment.",
    limit_reached: "Ce chat a atteint sa limite pour le moment. Revenez plus tard.",
  },
};

const pt: Messages = {
  name: "Português",
  ai: "IA",
  aiNotice: "Estás a falar com um assistente de IA.",
  poweredBy: "Com tecnologia de",
  close: "Fechar o chat",
  send: "Enviar",
  message: "Mensagem",
  content: "Conteúdo do chat",
  conversation: "Conversa",
  you: "Tu:",
  assistant: "Assistente:",
  table: "Tabela",
  newTab: "(abre num novo separador)",
  loading: "A carregar…",
  typing: "A escrever…",
  retry: "Tentar novamente",
  newConversation: "Nova conversa",
  dismissProactive: "Dispensar a mensagem",
  restarted: "Nova conversa iniciada.",
  rememberConversation: "Lembrar esta conversa neste dispositivo",
  rememberHint: (days: number) =>
    `O chat guarda aqui apenas o seu identificador e a sua validade (e o teu idioma, se o escolheres) até ${days} dias desde o início da conversa, para poderes continuar noutro separador ou visita. Podes desativá-lo ou iniciar uma nova conversa para a esquecer.`,
  remembered: "Esta conversa será lembrada neste dispositivo.",
  forgotten: "Esta conversa não será lembrada neste dispositivo.",
  rememberFailed: "Não foi possível lembrar esta conversa neste dispositivo.",
  changeLanguage: "Mudar de idioma",
  languageError: "Não foi possível mudar o idioma. Tenta novamente.",
  noAnswer: "Não foi possível obter a resposta. Tenta novamente.",
  noAnswerYet: (seconds: number) => `Não foi possível obter a resposta. Tenta novamente daqui a ${waitPt(seconds)}.`,
  startError: "Não foi possível iniciar o chat. Tenta novamente.",
  incomplete: "Resposta incompleta",
  feedbackGroup: "Avaliar esta resposta",
  feedbackHelpful: "Resposta útil",
  feedbackNotHelpful: "Resposta não útil",
  feedbackError: "Não foi possível guardar a avaliação. Tenta novamente.",
  feedbackUnavailable: "Esta resposta já não pode ser avaliada.",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "Enviaste demasiadas mensagens. Espera um momento e tenta novamente."
      : `Enviaste demasiadas mensagens. Tenta novamente daqui a ${waitPt(seconds)}.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "Neste momento não é possível abrir mais chats. Espera um momento e tenta novamente."
      : `Neste momento não é possível abrir mais chats. Tenta novamente daqui a ${waitPt(seconds)}.`,
  privacy: "Política de privacidade",
  legal: "Aviso legal",
  status: {
    paused: "Este chat está em pausa. Volta mais tarde.",
    unavailable: "Este chat não está disponível neste momento.",
    limit_reached: "Este chat atingiu o seu limite por agora. Volta mais tarde.",
  },
};

const de: Messages = {
  name: "Deutsch",
  ai: "KI",
  aiNotice: "Du chattest mit einem KI-Assistenten.",
  poweredBy: "Bereitgestellt von",
  close: "Chat schließen",
  send: "Senden",
  message: "Nachricht",
  content: "Chatinhalt",
  conversation: "Unterhaltung",
  you: "Du:",
  assistant: "Assistent:",
  table: "Tabelle",
  newTab: "(öffnet in einem neuen Tab)",
  loading: "Wird geladen…",
  typing: "Schreibt…",
  retry: "Erneut versuchen",
  newConversation: "Neue Unterhaltung",
  dismissProactive: "Nachricht schließen",
  restarted: "Neue Unterhaltung gestartet.",
  rememberConversation: "Diese Unterhaltung auf diesem Gerät merken",
  rememberHint: (days: number) =>
    `Der Chat speichert hier nur ihre Kennung und ihr Ablaufdatum (und deine Sprache, wenn du eine wählst) für bis zu ${days} Tage ab Beginn der Unterhaltung, damit du in einem anderen Tab oder bei einem späteren Besuch weitermachen kannst. Du kannst das ausschalten oder eine neue Unterhaltung starten, um sie zu vergessen.`,
  remembered: "Diese Unterhaltung wird auf diesem Gerät gemerkt.",
  forgotten: "Diese Unterhaltung wird auf diesem Gerät nicht gemerkt.",
  rememberFailed: "Diese Unterhaltung konnte auf diesem Gerät nicht gemerkt werden.",
  changeLanguage: "Sprache ändern",
  languageError: "Die Sprache konnte nicht geändert werden. Bitte versuche es erneut.",
  noAnswer: "Die Antwort konnte nicht empfangen werden. Bitte versuche es erneut.",
  noAnswerYet: (seconds: number) => `Die Antwort konnte nicht empfangen werden. Versuche es in ${waitDe(seconds)} erneut.`,
  startError: "Der Chat konnte nicht gestartet werden. Bitte versuche es erneut.",
  incomplete: "Unvollständige Antwort",
  feedbackGroup: "Diese Antwort bewerten",
  feedbackHelpful: "Hilfreiche Antwort",
  feedbackNotHelpful: "Nicht hilfreiche Antwort",
  feedbackError: "Deine Bewertung konnte nicht gespeichert werden. Bitte versuche es erneut.",
  feedbackUnavailable: "Diese Antwort kann nicht mehr bewertet werden.",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "Du hast zu viele Nachrichten gesendet. Warte einen Moment und versuche es dann erneut."
      : `Du hast zu viele Nachrichten gesendet. Versuche es in ${waitDe(seconds)} erneut.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "Gerade können keine weiteren Chats geöffnet werden. Warte einen Moment und versuche es dann erneut."
      : `Gerade können keine weiteren Chats geöffnet werden. Versuche es in ${waitDe(seconds)} erneut.`,
  privacy: "Datenschutzerklärung",
  legal: "Impressum",
  status: {
    paused: "Dieser Chat ist pausiert. Schau später wieder vorbei.",
    unavailable: "Dieser Chat ist gerade nicht verfügbar.",
    limit_reached: "Dieser Chat hat sein Limit vorerst erreicht. Schau später wieder vorbei.",
  },
};

const it: Messages = {
  name: "Italiano",
  ai: "IA",
  aiNotice: "Stai parlando con un assistente IA.",
  poweredBy: "Realizzato con",
  close: "Chiudi la chat",
  send: "Invia",
  message: "Messaggio",
  content: "Contenuto della chat",
  conversation: "Conversazione",
  you: "Tu:",
  assistant: "Assistente:",
  table: "Tabella",
  newTab: "(si apre in una nuova scheda)",
  loading: "Caricamento…",
  typing: "Sta scrivendo…",
  retry: "Riprova",
  newConversation: "Nuova conversazione",
  dismissProactive: "Chiudi il messaggio",
  restarted: "Nuova conversazione avviata.",
  rememberConversation: "Ricorda questa conversazione su questo dispositivo",
  rememberHint: (days: number) =>
    `La chat salva qui solo il suo identificatore e la sua scadenza (e la tua lingua, se la scegli) per un massimo di ${days} giorni dall’inizio della conversazione, così puoi continuare in un’altra scheda o visita. Puoi disattivarlo o avviare una nuova conversazione per dimenticarla.`,
  remembered: "Questa conversazione verrà ricordata su questo dispositivo.",
  forgotten: "Questa conversazione non verrà ricordata su questo dispositivo.",
  rememberFailed: "Non è stato possibile ricordare questa conversazione su questo dispositivo.",
  changeLanguage: "Cambia lingua",
  languageError: "Impossibile cambiare la lingua. Riprova.",
  noAnswer: "Impossibile ottenere la risposta. Riprova.",
  noAnswerYet: (seconds: number) => `Impossibile ottenere la risposta. Riprova tra ${waitIt(seconds)}.`,
  startError: "Impossibile avviare la chat. Riprova.",
  incomplete: "Risposta incompleta",
  feedbackGroup: "Valuta questa risposta",
  feedbackHelpful: "Risposta utile",
  feedbackNotHelpful: "Risposta non utile",
  feedbackError: "Non è stato possibile salvare la valutazione. Riprova.",
  feedbackUnavailable: "Questa risposta non può più essere valutata.",
  rateLimited: (seconds?: number) =>
    seconds === undefined
      ? "Hai inviato troppi messaggi. Attendi un momento e riprova."
      : `Hai inviato troppi messaggi. Riprova tra ${waitIt(seconds)}.`,
  startLimited: (seconds?: number) =>
    seconds === undefined
      ? "Al momento non è possibile aprire altre chat. Attendi un momento e riprova."
      : `Al momento non è possibile aprire altre chat. Riprova tra ${waitIt(seconds)}.`,
  privacy: "Informativa sulla privacy",
  legal: "Note legali",
  status: {
    paused: "Questa chat è in pausa. Torna più tardi.",
    unavailable: "Questa chat non è disponibile al momento.",
    limit_reached: "Questa chat ha raggiunto il suo limite per ora. Torna più tardi.",
  },
};

const MESSAGES: Partial<Record<string, Messages>> = { es, en, fr, pt, de, it };

/** The texts of a language by its primary subtag; a language the widget does not know falls back to English. */
export function messagesFor(language: string): Messages {
  return MESSAGES[language.toLowerCase().split("-")[0] ?? ""] ?? en;
}

/** A language's name in that language, for the picker; its tag when the widget does not know it. */
export function languageName(language: string): string {
  return MESSAGES[language.toLowerCase().split("-")[0] ?? ""]?.name ?? language;
}

/** The visitor only ever sees the localized message or the interface default, never a reason. */
export function statusMessage(status: PublicStatus, t: Messages): string {
  if (status.message) return status.message;
  return status.state === "active" ? t.status.unavailable : t.status[status.state];
}
