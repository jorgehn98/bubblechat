import { z } from "zod";

import { isPublicHttpsUrl } from "@/platform/validation";

/** Fixed in this stage: the panel and the default texts exist in these two, and the first is the default. */
export const LANGUAGES = ["es", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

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
});

export type LangTexts = z.output<typeof langTextsSchema>;
export type AppearanceTexts = Record<Language, LangTexts>;

/** Per language, the fields to change: the ones left out keep their value (buttons are replaced as a whole). */
export const textsPatchSchema = z.strictObject({
  es: langTextsSchema.partial().optional(),
  en: langTextsSchema.partial().optional(),
});

export type TextsPatch = z.input<typeof textsPatchSchema>;
/** A parsed patch: per language, the fields to change. */
export type TextsPatchValues = z.output<typeof textsPatchSchema>;

/** What a new appearance starts with in each language, plus the two texts the widget needs but the editor does not store. */
export interface DefaultTexts {
  stored: LangTexts;
  launcherLabel: string;
  inputPlaceholder: string;
}

export const defaultTexts: Record<Language, DefaultTexts> = {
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
    },
    launcherLabel: "Chatea con nosotros",
    inputPlaceholder: "Escribe tu mensaje…",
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
    },
    launcherLabel: "Chat with us",
    inputPlaceholder: "Type your message…",
  },
};

/** The texts of a new appearance: fresh copies, so nothing shares the defaults. */
export function initialTexts(): AppearanceTexts {
  return { es: structuredClone(defaultTexts.es.stored), en: structuredClone(defaultTexts.en.stored) };
}
