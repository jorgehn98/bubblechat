import type { PublicConfig, PublicStatus, WelcomeButton } from "../src/api/types.ts";

// Mock appearances for the development server. Brand names, URLs and texts are
// placeholders: never put real client data here.

export type Language = "es" | "en";

type LocalizedTexts = PublicConfig["texts"];

export type MockAppearance = {
  id: string;
  languages: Language[];
  theme: PublicConfig["theme"];
  style: PublicConfig["style"];
  brand: PublicConfig["brand"];
  texts: Record<Language, LocalizedTexts>;
  state: PublicStatus["state"];
  /** Visitor-facing status message per language, used when `state` is not `active`. */
  stateMessage?: Record<Language, string>;
  origins: string[];
};

const poweredBy: PublicConfig["poweredBy"] = {
  show: true,
  label: "BubbleChat",
  url: "https://github.com/jorgehn98/bubblechat",
};

function buttons(language: Language): WelcomeButton[] {
  return language === "es"
    ? [
        { label: "¿Qué horario tenéis?", kind: "message", value: "¿Qué horario tenéis?" },
        { label: "Ver catálogo", kind: "link", value: "https://example.com/catalog" },
      ]
    : [
        { label: "What are your opening hours?", kind: "message", value: "What are your opening hours?" },
        { label: "See the catalog", kind: "link", value: "https://example.com/catalog" },
      ];
}

function texts(brand: string): Record<Language, LocalizedTexts> {
  return {
    es: {
      launcherLabel: `Abrir el chat de ${brand}`,
      title: "Asistente",
      subtitle: `Te ayudamos con ${brand}`,
      aiNotice: "Estás hablando con una inteligencia artificial. Puede equivocarse.",
      privacyFirstLayer: `${brand} trata tus mensajes para responderte. Más información en la política de privacidad.`,
      privacyUrl: "https://example.com/privacy",
      legalUrl: "https://example.com/legal",
      welcome: "Hola, ¿en qué puedo ayudarte?",
      inputPlaceholder: "Escribe tu pregunta…",
      buttons: buttons("es"),
    },
    en: {
      launcherLabel: `Open the ${brand} chat`,
      title: "Assistant",
      subtitle: `Help with ${brand}`,
      aiNotice: "You are talking to an artificial intelligence. It can make mistakes.",
      privacyFirstLayer: `${brand} processes your messages to answer you. See the privacy policy for details.`,
      privacyUrl: "https://example.com/privacy",
      legalUrl: "https://example.com/legal",
      welcome: "Hi, how can I help you?",
      inputPlaceholder: "Type your question…",
      buttons: buttons("en"),
    },
  };
}

export const pausedMessage: Record<Language, string> = {
  es: "El chat está en pausa. Vuelve a intentarlo más tarde.",
  en: "The chat is paused. Please try again later.",
};

export function createAppearances(allowedOrigin: string): Map<string, MockAppearance> {
  const list: MockAppearance[] = [
    {
      id: "demo",
      languages: ["es", "en"],
      theme: "light",
      // Empty accent: the widget treats an empty or invalid accent as neutral.
      style: { accent: "", radius: "lg", position: "right" },
      brand: { name: "Acme Lighting" },
      texts: texts("Acme Lighting"),
      state: "active",
      origins: [allowedOrigin],
    },
    {
      id: "coat",
      languages: ["es", "en"],
      theme: "auto",
      style: { accent: "#002d44", radius: "md", position: "left" },
      brand: { name: "Acme Outerwear" },
      texts: texts("Acme Outerwear"),
      state: "active",
      origins: [allowedOrigin],
    },
    {
      id: "dark",
      languages: ["es", "en"],
      theme: "dark",
      style: { accent: "#e11d48", radius: "sm", position: "right", density: "compact" },
      brand: { name: "Acme Studio" },
      texts: texts("Acme Studio"),
      state: "active",
      origins: [allowedOrigin],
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

/** Exact match, then primary subtag (en-GB → en), else the appearance's first language. */
export function fitLanguage(requested: string | null | undefined, supported: Language[]): Language {
  const fallback = supported[0] ?? "en";
  if (!requested) return fallback;
  const wanted = requested.trim().toLowerCase();
  const exact = supported.find((language) => language === wanted);
  if (exact) return exact;
  const primary = wanted.split("-")[0];
  return supported.find((language) => language === primary) ?? fallback;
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
    poweredBy,
    status: publicStatus(appearance, language),
  };
}