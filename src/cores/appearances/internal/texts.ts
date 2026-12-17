import { z } from "zod";

import { VISITOR_LANGUAGES, type VisitorLanguage } from "@/platform/i18n/visitor-languages";
import { isPublicHttpsUrl } from "@/platform/validation";

/** A visitor language: the bot chooses which are active and which is the default (BOT-D14, APP-D1). */
export type Language = VisitorLanguage;

export const MAX_BUTTONS = 6;

const text = (max: number) => z.string().trim().max(max, "too_long");
const requiredText = (max: number) => z.string().trim().min(1, "required").max(max, "too_long");
const href = (value: string) => new URL(value).href;

/** An https link, or the empty string for none. */
const optionalUrl = z
  .string()
  .trim()
  .max(2048, "too_long")
  .refine((value) => value === "" || isPublicHttpsUrl(value), "invalid")
  .transform((value) => (value === "" ? "" : href(value)));

const label = requiredText(40);

/** A welcome button: `message` sends its value as the visitor's message, `link` opens it (https only). */
const buttonSchema = z.discriminatedUnion("kind", [
  z.strictObject({ label, kind: z.literal("message"), value: requiredText(200) }),
  z.strictObject({
    label,
    kind: z.literal("link"),
    value: z.string().trim().max(2048, "too_long").refine(isPublicHttpsUrl, "invalid").transform(href),
  }),
]);

/** Everything the visitor reads, in one language. `aiNotice` and `privacy` are never empty. */
export const langTextsSchema = z.strictObject({
  welcome: text(500),
  buttons: z.array(buttonSchema).max(MAX_BUTTONS, "too_many"),
  aiNotice: requiredText(400),
  /** The first privacy layer, shown before the first message. */
  privacy: requiredText(1500),
  /** Shown before the visitor leaves contact data. */
  contactNotice: text(500),
  statusPaused: text(300),
  statusUnavailable: text(300),
  statusLimit: text(300),
  privacyUrl: optionalUrl,
  legalUrl: optionalUrl,
  /** The launcher button's accessible name; empty = the language's default, chosen when read (APP-D5). */
  launcherLabel: text(80),
  /** The hint of the empty message box; empty = the language's default, chosen when read (APP-D5). */
  inputPlaceholder: text(80),
  /** The proactive bubble's message; empty = the language's default, chosen when read (APP-D5). */
  proactiveMessage: text(200),
});

export type LangTexts = z.output<typeof langTextsSchema>;
/** Stored by language: only the languages that have been saved; any other reads its default texts (APP-D1). */
export type AppearanceTexts = Partial<Record<Language, LangTexts>>;

const langPatchSchema = langTextsSchema.partial().optional();

/**
 * Per language of the catalogue, the fields to change: the ones left out keep their value (buttons are replaced as a
 * whole). A language without stored texts starts from its defaults. Any language of the catalogue is accepted,
 * active or not: what is active only decides what the widget offers.
 */
export const textsPatchSchema = z.strictObject(
  Object.fromEntries(VISITOR_LANGUAGES.map((language) => [language, langPatchSchema])) as Record<Language, typeof langPatchSchema>,
);

export type TextsPatch = z.input<typeof textsPatchSchema>;
/** A parsed patch: per language, the fields to change. */
export type TextsPatchValues = z.output<typeof textsPatchSchema>;

/**
 * What each language reads until its texts are saved, plus the launcher label, input placeholder and proactive bubble
 * message the widget shows while the stored ones are empty (they are stored empty, so an untouched language stays
 * unstored). Same content and register in every language: «tú» in Spanish, «du» in German, «tu» in Italian and
 * European Portuguese (without «você»), «vous» in French. The privacy layer is neutral; the client reviews it.
 */
export interface DefaultTexts {
  stored: LangTexts;
  launcherLabel: string;
  inputPlaceholder: string;
  proactiveMessage: string;
}

export const defaultTexts: Readonly<Record<Language, DefaultTexts>> = {
  es: {
    stored: {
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
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Chatea con nosotros",
    inputPlaceholder: "Escribe tu mensaje…",
    proactiveMessage: "Hola, ¿necesitas ayuda?",
  },
  en: {
    stored: {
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
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Chat with us",
    inputPlaceholder: "Type your message…",
    proactiveMessage: "Hi, need any help?",
  },
  fr: {
    stored: {
      welcome: "Bonjour, comment puis-je vous aider ?",
      buttons: [],
      aiNotice: "Vous échangez avec un assistant d’intelligence artificielle, pas avec une personne.",
      privacy:
        "Vos messages sont envoyés à un service d’intelligence artificielle pour générer la réponse et sont conservés pour pouvoir poursuivre la conversation. Ne partagez pas de données sensibles.",
      contactNotice: "Si vous nous laissez vos coordonnées, nous les utiliserons uniquement pour répondre à votre demande.",
      statusPaused: "L’assistant est en pause pour le moment. Veuillez réessayer plus tard.",
      statusUnavailable: "L’assistant n’est pas disponible pour le moment. Veuillez réessayer dans quelques minutes.",
      statusLimit: "L’assistant a atteint sa limite d’utilisation pour le moment. Veuillez réessayer plus tard.",
      privacyUrl: "",
      legalUrl: "",
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Discutez avec nous",
    inputPlaceholder: "Écrivez votre message…",
    proactiveMessage: "Bonjour, avez-vous besoin d’aide ?",
  },
  pt: {
    stored: {
      welcome: "Olá, como posso ajudar?",
      buttons: [],
      aiNotice: "Estás a falar com um assistente de inteligência artificial, não com uma pessoa.",
      privacy:
        "As tuas mensagens são enviadas para um serviço de inteligência artificial para gerar a resposta e são guardadas para que a conversa possa continuar. Não partilhes dados sensíveis.",
      contactNotice: "Se nos deixares os teus dados de contacto, vamos usá-los apenas para responder ao teu pedido.",
      statusPaused: "O assistente está em pausa neste momento. Tenta novamente mais tarde.",
      statusUnavailable: "O assistente não está disponível neste momento. Tenta novamente dentro de alguns minutos.",
      statusLimit: "O assistente atingiu o limite de utilização por agora. Tenta novamente mais tarde.",
      privacyUrl: "",
      legalUrl: "",
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Fala connosco",
    inputPlaceholder: "Escreve a tua mensagem…",
    proactiveMessage: "Olá, precisas de ajuda?",
  },
  de: {
    stored: {
      welcome: "Hallo, wie kann ich dir helfen?",
      buttons: [],
      aiNotice: "Du sprichst mit einem Assistenten auf Basis künstlicher Intelligenz, nicht mit einem Menschen.",
      privacy:
        "Deine Nachrichten werden an einen Dienst für künstliche Intelligenz gesendet, um die Antwort zu erzeugen, und gespeichert, damit das Gespräch fortgesetzt werden kann. Bitte teile keine sensiblen Daten.",
      contactNotice: "Wenn du uns deine Kontaktdaten hinterlässt, verwenden wir sie nur, um deine Anfrage zu beantworten.",
      statusPaused: "Der Assistent ist gerade pausiert. Bitte versuche es später noch einmal.",
      statusUnavailable: "Der Assistent ist gerade nicht verfügbar. Bitte versuche es in ein paar Minuten noch einmal.",
      statusLimit: "Der Assistent hat sein Nutzungslimit vorerst erreicht. Bitte versuche es später noch einmal.",
      privacyUrl: "",
      legalUrl: "",
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Chatte mit uns",
    inputPlaceholder: "Schreib deine Nachricht…",
    proactiveMessage: "Hallo, brauchst du Hilfe?",
  },
  it: {
    stored: {
      welcome: "Ciao, come posso aiutarti?",
      buttons: [],
      aiNotice: "Stai parlando con un assistente di intelligenza artificiale, non con una persona.",
      privacy:
        "I tuoi messaggi vengono inviati a un servizio di intelligenza artificiale per generare la risposta e vengono conservati per poter continuare la conversazione. Non condividere dati sensibili.",
      contactNotice: "Se ci lasci i tuoi dati di contatto, li useremo solo per rispondere alla tua richiesta.",
      statusPaused: "L’assistente è in pausa in questo momento. Riprova più tardi.",
      statusUnavailable: "L’assistente non è disponibile in questo momento. Riprova tra qualche minuto.",
      statusLimit: "L’assistente ha raggiunto per ora il suo limite di utilizzo. Riprova più tardi.",
      privacyUrl: "",
      legalUrl: "",
      launcherLabel: "",
      inputPlaceholder: "",
      proactiveMessage: "",
    },
    launcherLabel: "Chatta con noi",
    inputPlaceholder: "Scrivi il tuo messaggio…",
    proactiveMessage: "Ciao, hai bisogno di aiuto?",
  },
};

/** The default texts of every language: fresh copies, so nothing shares the defaults (the new-appearance screen starts from them). */
export function initialTexts(): Record<Language, LangTexts> {
  return Object.fromEntries(VISITOR_LANGUAGES.map((language) => [language, structuredClone(defaultTexts[language].stored)])) as Record<Language, LangTexts>;
}

/**
 * The languages every appearance stores whole, edited or not: the previous release reads `texts.es` and `texts.en`
 * without checking, and must still run on what this one writes after a rollback (expand and contract, APP-D1).
 */
export const ALWAYS_STORED = ["es", "en"] as const satisfies readonly Language[];

/** What a new appearance stores before its own texts are laid over: the defaults of `ALWAYS_STORED`, as fresh copies. */
export function storedFromStart(): AppearanceTexts {
  return Object.fromEntries(ALWAYS_STORED.map((language) => [language, structuredClone(defaultTexts[language].stored)]));
}

/** The fields added after release 1.0.8: texts saved before them lack these keys. */
type LaterFields = "launcherLabel" | "inputPlaceholder" | "proactiveMessage";
/** Stored texts of one language, possibly older than `LaterFields`. */
type StoredLangTexts = Omit<LangTexts, LaterFields> & Partial<Pick<LangTexts, LaterFields>>;

/**
 * The texts a language reads: the stored ones, or a fresh copy of its defaults if none were ever saved. Texts saved
 * before the launcher label, the input placeholder and the proactive message were stored lack them, and read them
 * empty (their defaults).
 */
export function textsOf(texts: AppearanceTexts, language: Language): LangTexts {
  const stored: StoredLangTexts | undefined = texts[language];
  if (stored === undefined) return structuredClone(defaultTexts[language].stored);
  return {
    ...stored,
    launcherLabel: stored.launcherLabel ?? "",
    inputPlaceholder: stored.inputPlaceholder ?? "",
    proactiveMessage: stored.proactiveMessage ?? "",
  };
}

/** The stored languages only, each complete as `textsOf` reads it: what an update compares and writes over. */
export function completeTexts(texts: AppearanceTexts): AppearanceTexts {
  return Object.fromEntries((Object.keys(texts) as Language[]).map((language) => [language, textsOf(texts, language)]));
}
