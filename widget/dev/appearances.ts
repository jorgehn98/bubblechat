import type { PublicConfig, PublicStatus, WelcomeButton } from "../src/api/types.ts";

// Mock appearances for the development server. Brand names, URLs and texts are
// placeholders: never put real client data here.

/** The catalogue of visitor languages the server offers (PRD widget-languages). */
export const LANGUAGES = ["es", "en", "fr", "pt", "de", "it"] as const;
export type Language = (typeof LANGUAGES)[number];

/** A public placeholder service: the host of the pictures of `/image`. */
export const IMAGE_HOST = "picsum.photos";

type LocalizedTexts = PublicConfig["texts"];

export type MockAppearance = {
  id: string;
  /** The bot's active languages, the default first, as `/config` lists them. */
  languages: Language[];
  theme: PublicConfig["theme"];
  style: PublicConfig["style"];
  brand: PublicConfig["brand"];
  texts: Record<Language, LocalizedTexts>;
  state: PublicStatus["state"];
  /** Visitor-facing status message per language, used when `state` is not `active`. */
  stateMessage?: Record<Language, string>;
  /** Show thumbs up/down under stored assistant answers (default false). */
  feedbackEnabled?: boolean;
  origins: string[];
  /** Present only when the appearance enables persistent conversations (APP-D19). */
  conversationPersistence?: { days: number };
  /** Missing means the default: off, after_delay, 10 s. */
  proactive?: PublicConfig["proactive"];
};

const poweredBy: PublicConfig["poweredBy"] = {
  show: true,
  label: "BubbleChat",
  url: "https://github.com/jorgehn98/bubblechat",
};

const catalog = (label: string): WelcomeButton => ({ label, kind: "link", value: "https://example.com/catalog" });
const ask = (text: string): WelcomeButton => ({ label: text, kind: "message", value: text });

function texts(brand: string): Record<Language, LocalizedTexts> {
  const links = { privacyUrl: "https://example.com/privacy", legalUrl: "https://example.com/legal" };
  return {
    es: {
      launcherLabel: `Abrir el chat de ${brand}`,
      title: "Asistente",
      subtitle: `Te ayudamos con ${brand}`,
      aiNotice: "Estás hablando con una inteligencia artificial. Puede equivocarse.",
      privacyFirstLayer: `${brand} trata tus mensajes para responderte. Más información en la política de privacidad.`,
      ...links,
      welcome: "Hola, ¿en qué puedo ayudarte?",
      inputPlaceholder: "Escribe tu pregunta…",
      proactiveMessage: "Hola, ¿necesitas ayuda?",
      buttons: [ask("¿Qué horario tenéis?"), catalog("Ver catálogo")],
    },
    en: {
      launcherLabel: `Open the ${brand} chat`,
      title: "Assistant",
      subtitle: `Help with ${brand}`,
      aiNotice: "You are talking to an artificial intelligence. It can make mistakes.",
      privacyFirstLayer: `${brand} processes your messages to answer you. See the privacy policy for details.`,
      ...links,
      welcome: "Hi, how can I help you?",
      inputPlaceholder: "Type your question…",
      proactiveMessage: "Hi, need any help?",
      buttons: [ask("What are your opening hours?"), catalog("See the catalog")],
    },
    fr: {
      launcherLabel: `Ouvrir le chat de ${brand}`,
      title: "Assistant",
      subtitle: `Aide pour ${brand}`,
      aiNotice: "Vous parlez avec une intelligence artificielle. Elle peut se tromper.",
      privacyFirstLayer: `${brand} traite vos messages pour vous répondre. Plus d’informations dans la politique de confidentialité.`,
      ...links,
      welcome: "Bonjour, comment puis-je vous aider ?",
      inputPlaceholder: "Écrivez votre question…",
      proactiveMessage: "Bonjour, avez-vous besoin d’aide ?",
      buttons: [ask("Quels sont vos horaires ?"), catalog("Voir le catalogue")],
    },
    pt: {
      launcherLabel: `Abrir o chat de ${brand}`,
      title: "Assistente",
      subtitle: `Ajuda com ${brand}`,
      aiNotice: "Estás a falar com uma inteligência artificial. Pode enganar-se.",
      privacyFirstLayer: `${brand} trata as tuas mensagens para te responder. Mais informação na política de privacidade.`,
      ...links,
      welcome: "Olá, em que posso ajudar?",
      inputPlaceholder: "Escreve a tua pergunta…",
      proactiveMessage: "Olá, precisas de ajuda?",
      buttons: [ask("Qual é o vosso horário?"), catalog("Ver catálogo")],
    },
    de: {
      launcherLabel: `Chat von ${brand} öffnen`,
      title: "Assistent",
      subtitle: `Hilfe zu ${brand}`,
      aiNotice: "Du sprichst mit einer künstlichen Intelligenz. Sie kann sich irren.",
      privacyFirstLayer: `${brand} verarbeitet deine Nachrichten, um dir zu antworten. Mehr dazu in der Datenschutzerklärung.`,
      ...links,
      welcome: "Hallo, wie kann ich dir helfen?",
      inputPlaceholder: "Schreib deine Frage…",
      proactiveMessage: "Hallo, brauchst du Hilfe?",
      buttons: [ask("Wann habt ihr geöffnet?"), catalog("Katalog ansehen")],
    },
    it: {
      launcherLabel: `Apri la chat di ${brand}`,
      title: "Assistente",
      subtitle: `Ti aiutiamo con ${brand}`,
      aiNotice: "Stai parlando con un’intelligenza artificiale. Può sbagliare.",
      privacyFirstLayer: `${brand} tratta i tuoi messaggi per risponderti. Maggiori informazioni nell’informativa sulla privacy.`,
      ...links,
      welcome: "Ciao, come posso aiutarti?",
      inputPlaceholder: "Scrivi la tua domanda…",
      proactiveMessage: "Ciao, hai bisogno di aiuto?",
      buttons: [ask("Quali sono i vostri orari?"), catalog("Vedi il catalogo")],
    },
  };
}

export const pausedMessage: Record<Language, string> = {
  es: "El chat está en pausa. Vuelve a intentarlo más tarde.",
  en: "The chat is paused. Please try again later.",
  fr: "Le chat est en pause. Réessayez plus tard.",
  pt: "O chat está em pausa. Tenta novamente mais tarde.",
  de: "Der Chat ist pausiert. Versuche es später noch einmal.",
  it: "La chat è in pausa. Riprova più tardi.",
};

export function createAppearances(allowedOrigin: string): Map<string, MockAppearance> {
  const list: MockAppearance[] = [
    {
      id: "demo",
      languages: ["es", "en"],
      theme: "light",
      // Empty accent: the widget treats an empty or invalid accent as neutral.
      style: { accent: "", radius: "lg", position: "right" },
      brand: { name: "Acme Cycles" },
      texts: texts("Acme Cycles"),
      feedbackEnabled: true,
      state: "active",
      origins: [allowedOrigin],
    },
    {
      // Several languages with a default that is not the first of the catalogue, for the language picker.
      id: "multi",
      languages: ["en", "es", "fr", "de"],
      theme: "light",
      style: { accent: "#0f766e", radius: "lg", position: "right" },
      brand: { name: "Acme Travel" },
      texts: texts("Acme Travel"),
      state: "active",
      origins: [allowedOrigin],
    },
    {
      // Proactive bubble after a delay; read with ?a=proactive to walk it.
      id: "proactive",
      languages: ["es", "en"],
      theme: "light",
      style: { accent: "#0f766e", radius: "lg", position: "right" },
      brand: { name: "Acme Cycles" },
      texts: texts("Acme Cycles"),
      state: "active",
      proactive: { enabled: true, trigger: "after_delay", delaySeconds: 2 },
      origins: [allowedOrigin],
    },
    {
      // Proactive bubble after inactivity, left and dark; read with ?a=proactive-idle to walk it.
      id: "proactive-idle",
      languages: ["es", "en"],
      theme: "dark",
      style: { accent: "#6b21a8", radius: "md", position: "left" },
      brand: { name: "Acme Studio" },
      texts: texts("Acme Studio"),
      state: "active",
      proactive: { enabled: true, trigger: "idle", delaySeconds: 2 },
      origins: [allowedOrigin],
    },
    {
      // A single language: no language picker.
      id: "solo",
      languages: ["it"],
      theme: "light",
      style: { accent: "", radius: "md", position: "right" },
      brand: { name: "Acme Pasta" },
      texts: texts("Acme Pasta"),
      state: "active",
      origins: [allowedOrigin],
    },
    {
      id: "coat",
      languages: ["es", "en", "pt"],
      theme: "auto",
      style: { accent: "#6b21a8", radius: "md", position: "left" },
      brand: { name: "Acme Outerwear" },
      texts: texts("Acme Outerwear"),
      state: "active",
      origins: [allowedOrigin],
    },
    {
      id: "dark",
      languages: ["es", "en", "de"],
      theme: "dark",
      style: { accent: "#e11d48", radius: "sm", position: "right", density: "compact" },
      brand: { name: "Acme Studio" },
      texts: texts("Acme Studio"),
      feedbackEnabled: true,
      state: "active",
      origins: [allowedOrigin],
    },
    {
      id: "persist",
      languages: ["es", "en"],
      theme: "light",
      style: { accent: "#0f766e", radius: "lg", position: "right" },
      brand: { name: "Acme Account" },
      texts: texts("Acme Account"),
      state: "active",
      origins: [allowedOrigin],
      conversationPersistence: { days: 30 },
    },
    {
      id: "paused",
      languages: ["es", "en"],
      theme: "light",
      style: { accent: "#0f766e", radius: "lg", position: "right" },
      brand: { name: "Acme Bakery" },
      texts: texts("Acme Bakery"),
      state: "paused",
      stateMessage: pausedMessage,
      origins: [allowedOrigin],
    },
  ];
  return new Map(list.map((appearance) => [appearance.id, appearance]));
}

/** As the real server: at most this many candidates in `lang`, and longer tags are ignored. */
const MAX_CANDIDATES = 8;
const MAX_TAG_LENGTH = 35;

/**
 * The first candidate of a comma-separated list that fits (exact, then primary subtag: en-GB → en),
 * else the default, which is the appearance's first language.
 */
export function fitLanguage(requested: string | null | undefined, supported: Language[]): Language {
  const candidates = (requested ?? "")
    .split(",")
    .slice(0, MAX_CANDIDATES)
    .map((tag) => tag.trim().replaceAll("_", "-").toLowerCase())
    .filter((tag) => tag && tag.length <= MAX_TAG_LENGTH);
  for (const wanted of candidates) {
    const fit =
      supported.find((language) => language === wanted) ?? supported.find((language) => language === wanted.split("-")[0]);
    if (fit) return fit;
  }
  return supported[0] ?? "en";
}

export function publicStatus(appearance: MockAppearance, language: Language): PublicStatus {
  if (appearance.state === "active") return { state: "active" };
  const message = appearance.stateMessage?.[language];
  return message ? { state: appearance.state, message } : { state: appearance.state };
}

export function publicConfig(appearance: MockAppearance, language: Language): PublicConfig {
  return {
    appearanceId: appearance.id,
    language,
    languages: [...appearance.languages],
    theme: appearance.theme,
    style: appearance.style,
    brand: appearance.brand,
    texts: appearance.texts[language],
    imageHosts: [IMAGE_HOST],
    feedbackEnabled: appearance.feedbackEnabled === true,
    poweredBy,
    ...(appearance.conversationPersistence ? { conversationPersistence: appearance.conversationPersistence } : {}),
    proactive: appearance.proactive ?? { enabled: false, trigger: "after_delay", delaySeconds: 10 },
    status: publicStatus(appearance, language),
  };
}
