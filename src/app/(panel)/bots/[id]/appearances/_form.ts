import type { AppearancePatch, CreateAppearanceInput, ImageKind, Language, TextsPatch } from "@/cores/appearances";
import { VISITOR_LANGUAGES } from "@/platform/i18n/visitor-languages";

import type { ErrorTarget } from "../../../_errors";

/** The core allows 6 buttons; reading one more lets it answer `too_many` without a request being able to make us loop over thousands. */
const MAX_BUTTONS_READ = 7;

const TEXT_FIELDS = [
  "welcome",
  "aiNotice",
  "privacy",
  "contactNotice",
  "statusPaused",
  "statusUnavailable",
  "statusLimit",
  "privacyUrl",
  "legalUrl",
  "launcherLabel",
  "inputPlaceholder",
  "proactiveMessage",
] as const;

const text = (formData: FormData, name: string): string | undefined => {
  const value = formData.get(name);
  return typeof value === "string" ? value : undefined;
};

/** The allowed value that `value` is, or undefined: a radio that was tampered with counts as not sent. */
function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

/**
 * The texts the editor posted, as a patch: per language, every field it posted and the whole
 * list of buttons (replaced as a whole, so none posted means none left). The editor shows a tab per
 * language the bot offers; the languages of the catalogue are read, and the core checks them. A
 * language whose AI notice was not posted was not on the form, and stays as it is (an inactive
 * one keeps its saved texts, APP-D1).
 */
export function readTexts(formData: FormData): TextsPatch | undefined {
  const patch: TextsPatch = {};
  for (const code of VISITOR_LANGUAGES) {
    // The editor always posts the AI notice, even empty (the core then rejects it).
    if (!formData.has(`texts.${code}.aiNotice`)) continue;
    const fields: NonNullable<TextsPatch[Language]> = {};
    for (const field of TEXT_FIELDS) {
      const value = text(formData, `texts.${code}.${field}`);
      if (value !== undefined) fields[field] = value;
    }
    const buttons: NonNullable<typeof fields.buttons> = [];
    for (let i = 0; i < MAX_BUTTONS_READ && formData.has(`texts.${code}.buttons.${i}.label`); i++) {
      const at = `texts.${code}.buttons.${i}`;
      buttons.push({
        label: text(formData, `${at}.label`) ?? "",
        kind: text(formData, `${at}.kind`) === "link" ? "link" : "message",
        value: text(formData, `${at}.value`) ?? "",
      });
    }
    fields.buttons = buttons;
    patch[code] = fields;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/**
 * Identity, style and signature as the editor posts them (the editor's `visitor` theme is the
 * core's `auto`, its `coat` the core's `accent`), or undefined when that part of the form was
 * not posted. A disabled fieldset posts nothing: its absence is "not sent", never "cleared".
 * `name` always posts when the identity fieldset does, even empty, so it tells the two apart.
 */
export function readStyle(formData: FormData): Omit<AppearancePatch, "texts"> | undefined {
  if (!formData.has("name")) return undefined;
  const theme = text(formData, "theme");
  const mode = oneOf(text(formData, "poweredBy.mode"), ["inherit", "override", "hide"]);
  const trigger = oneOf(text(formData, "proactive.trigger"), ["after_delay", "idle"]);
  const rawDelay = text(formData, "proactive.delaySeconds")?.trim() ?? "";
  // A form cached from the previous release posts no proactive field: absent means keep what is stored.
  const hasProactive =
    formData.has("proactive.enabled") || formData.has("proactive.trigger") || formData.has("proactive.delaySeconds");
  // An older cached editor posts neither marker nor checkbox: absent means keep what is stored.
  const hasPersistenceField = formData.has("conversationPersistence.present") || formData.has("conversationPersistence");
  return {
    name: text(formData, "name"),
    domains: formData.getAll("domains").filter((domain) => typeof domain === "string"),
    accent: text(formData, "coat"),
    theme: oneOf(theme === "visitor" ? "auto" : theme, ["light", "dark", "auto"]),
    position: oneOf(text(formData, "position"), ["left", "right"]),
    radius: oneOf(text(formData, "radius"), ["sm", "md", "lg"]),
    ...(hasPersistenceField && { conversationPersistence: formData.get("conversationPersistence") === "on" }),
    // Empty, decimal or non-numeric delays go on as NaN so the core refuses them instead of reading 0.
    ...(hasProactive && {
      proactive: {
        enabled: formData.has("proactive.enabled"),
        // A tampered trigger goes on as invalid instead of being guessed.
        trigger: (trigger ?? "invalid") as "after_delay" | "idle",
        delaySeconds: /^\d+$/.test(rawDelay) ? Number(rawDelay) : Number.NaN,
      },
    }),
    // Name and link post only while the mode is "override".
    poweredBy: mode && { mode, name: text(formData, "poweredBy.name"), url: text(formData, "poweredBy.url") },
  };
}

/**
 * The patch of a save. A client user edits texts only: whatever style fields a request carries
 * are not read for it, so the patch never holds a key the core would refuse.
 */
export function appearancePatch(scope: "admin" | "client", formData: FormData): AppearancePatch {
  const style = scope === "admin" ? readStyle(formData) : undefined;
  const texts = readTexts(formData);
  return { ...definedOnly(style ?? {}), ...(texts && { texts }) };
}

const definedOnly = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as Partial<T>;

/** What a new appearance takes from the form: its identity, style and texts (the core lays the texts over its defaults). */
export function createInput(formData: FormData): CreateAppearanceInput {
  const style = readStyle(formData) ?? {};
  const texts = readTexts(formData);
  return {
    name: style.name ?? "",
    domains: style.domains ?? [],
    accent: style.accent ?? "",
    theme: style.theme ?? "auto",
    position: style.position ?? "right",
    radius: style.radius ?? "lg",
    ...(style.conversationPersistence !== undefined && { conversationPersistence: style.conversationPersistence }),
    ...(style.poweredBy && { poweredBy: style.poweredBy }),
    ...(style.proactive && { proactive: style.proactive }),
    ...(texts && { texts }),
  };
}

/** The version the form's values were loaded with, or undefined for a form that does not post one (APP-D20). */
export const loadedVersion = (formData: FormData): string | undefined => text(formData, "version");

/**
 * What the form asks for one image: bytes to store, null to remove it, undefined to keep it.
 * A file wins over its "remove" checkbox, and an empty file input (no file chosen) keeps it.
 */
export async function readImage(
  formData: FormData,
  kind: ImageKind,
): Promise<{ bytes: Uint8Array; type: string } | null | undefined> {
  const file = formData.get(kind);
  if (file instanceof File && file.size > 0) return { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type };
  return formData.get(`${kind}.remove`) === "on" ? null : undefined;
}

const LANGUAGE_PATTERN = VISITOR_LANGUAGES.join("|");
const TEXT_PATH = new RegExp(`^texts\\.(?:${LANGUAGE_PATTERN})\\.(${TEXT_FIELDS.join("|")})$`);
const BUTTON_VALUE_PATH = new RegExp(`^texts\\.(?:${LANGUAGE_PATTERN})\\.buttons\\.\\d+\\.value$`);

/**
 * Where the editor shows the error at a core path, by the name it reads it under. A path it has
 * no field for (a button's label, the theme…) is left to the form-level notice.
 */
export function appearanceTarget(path: string): ErrorTarget | undefined {
  switch (path) {
    case "name":
      return { key: "name", wording: "appearanceName" };
    case "accent":
      return { key: "coat", wording: "accent" };
    case "poweredBy.name":
      return { key: path, wording: "brandName" };
    case "poweredBy.url":
      return { key: path, wording: "brandUrl" };
    case "proactive.enabled":
      return { key: path };
    case "proactive.trigger":
      return { key: path, wording: "proactiveTrigger" };
    case "proactive.delaySeconds":
      return { key: path, wording: "proactiveDelaySeconds" };
    case "logo":
    case "avatar":
    case "domains":
      return { key: path };
  }
  // `domains.1` is one entry: the editor shows it under the list.
  if (path.startsWith("domains.")) return { key: "domains" };
  const field = TEXT_PATH.exec(path)?.[1];
  if (field !== undefined) return { key: path, wording: field === "privacyUrl" || field === "legalUrl" ? "httpsUrl" : undefined };
  if (BUTTON_VALUE_PATH.test(path)) return { key: path, wording: "httpsUrl" };
  return undefined;
}
