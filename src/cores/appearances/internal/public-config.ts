import { LANGUAGES, defaultTexts, type AppearanceTexts, type Language } from "./texts";

export type PoweredByMode = "inherit" | "override" | "hide";
export type ImageKind = "logo" | "avatar";

/**
 * What the widget receives, without `status` (added by publication). It mirrors
 * `PublicConfig` of widget/src/api/types.ts, which a core may not import: a test
 * (tests/unit/public-config-contract.test.ts) fails when the two drift apart.
 */
export interface AppearancePublicConfig {
  appearanceId: string;
  language: string;
  languages: string[];
  theme: "light" | "dark" | "auto";
  style: { accent: string; radius: "sm" | "md" | "lg"; position: "right" | "left"; density?: "comfortable" | "compact" };
  brand: { name: string; logoUrl?: string; avatarUrl?: string };
  texts: {
    launcherLabel: string;
    title: string;
    subtitle?: string;
    aiNotice: string;
    privacyFirstLayer: string;
    privacyUrl?: string;
    legalUrl?: string;
    welcome: string;
    inputPlaceholder: string;
    buttons: { label: string; kind: "message" | "link"; value: string }[];
  };
  poweredBy: { show: boolean; label?: string; url?: string };
}

/** The stored values the public configuration is built from. */
export interface PublicSource {
  id: string;
  name: string;
  accent: string;
  theme: "light" | "dark" | "auto";
  position: "left" | "right";
  radius: "sm" | "md" | "lg";
  languages: string[];
  texts: AppearanceTexts;
  poweredBy: { mode: PoweredByMode; name: string | null; url: string | null };
  /** Version of each image that exists, null for one that does not. */
  imageVersions: Record<ImageKind, number | null>;
}

export const isLanguage = (value: string): value is Language => (LANGUAGES as readonly string[]).includes(value);

/** The appearance's language closest to the requested one: exact, then its primary subtag, else the first. */
export function fitLanguage(requested: unknown, languages: readonly string[]): string {
  const first = languages[0] ?? LANGUAGES[0];
  if (typeof requested !== "string") return first;
  const wanted = requested.trim().toLowerCase().replaceAll("_", "-");
  if (languages.includes(wanted)) return wanted;
  const primary = wanted.split("-")[0] ?? "";
  return languages.includes(primary) ? primary : first;
}

/** Absolute URL of an image, versioned so a change busts every cache. */
export const imageUrl = (publicUrl: string, appearanceId: string, kind: ImageKind, version: number) =>
  `${publicUrl}/appearance-images/${appearanceId}/${kind}?v=${version}`;

/** The input field's text of a language: not stored, so the panel's preview reads it from here too. */
export const inputPlaceholderFor = (language: string) => defaultTexts[isLanguage(language) ? language : LANGUAGES[0]].inputPlaceholder;

/**
 * The public configuration of an appearance. Pure: it picks fields one by one, so a column added
 * to the appearance never reaches the widget by accident (no prompt, model, ids or domains).
 * Empty optional strings are left out; the notice and the privacy layer fall back to the default
 * text if they were ever empty.
 */
export function toPublicConfig(
  source: PublicSource,
  defaults: { name: string; url: string },
  requestedLanguage: unknown,
  publicUrl: string,
): AppearancePublicConfig {
  const language = fitLanguage(requestedLanguage, source.languages);
  const fallback = defaultTexts[isLanguage(language) ? language : LANGUAGES[0]];
  const stored = isLanguage(language) ? source.texts[language] : undefined;
  const t = stored ?? fallback.stored;
  const { logo, avatar } = source.imageVersions;
  const { mode } = source.poweredBy;
  return {
    appearanceId: source.id,
    language,
    languages: [...source.languages],
    theme: source.theme,
    style: { accent: source.accent, radius: source.radius, position: source.position },
    brand: {
      name: source.name,
      ...(logo === null ? {} : { logoUrl: imageUrl(publicUrl, source.id, "logo", logo) }),
      ...(avatar === null ? {} : { avatarUrl: imageUrl(publicUrl, source.id, "avatar", avatar) }),
    },
    texts: {
      launcherLabel: fallback.launcherLabel,
      title: source.name,
      aiNotice: t.aiNotice.trim() || fallback.stored.aiNotice,
      privacyFirstLayer: t.privacy.trim() || fallback.stored.privacy,
      ...(t.privacyUrl === "" ? {} : { privacyUrl: t.privacyUrl }),
      ...(t.legalUrl === "" ? {} : { legalUrl: t.legalUrl }),
      welcome: t.welcome,
      inputPlaceholder: inputPlaceholderFor(language),
      buttons: t.buttons.map(({ label, kind, value }) => ({ label, kind, value })),
    },
    poweredBy:
      mode === "hide"
        ? { show: false }
        : mode === "override"
          ? { show: true, label: source.poweredBy.name ?? defaults.name, url: source.poweredBy.url ?? defaults.url }
          : { show: true, label: defaults.name, url: defaults.url },
  };
}
