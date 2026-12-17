import { isVisitorLanguage } from "@/platform/i18n/visitor-languages";

import type { ProactiveConfig } from "./rules";
import { defaultTexts, textsOf, type AppearanceTexts, type Language } from "./texts";

export type PoweredByMode = "inherit" | "override" | "hide";
export type ImageKind = "logo" | "avatar";

/** Lifetime of a persistent conversation session: fixed, not sliding (APP-D19). Its hours (days * 24) must stay within setSessionExpiry's 720-hour maximum; the widget persistence route test checks it. */
export const CONVERSATION_PERSISTENCE_DAYS = 30;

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
    proactiveMessage: string;
    buttons: { label: string; kind: "message" | "link"; value: string }[];
  };
  imageHosts: string[];
  /** Whether the bot enables response feedback; the widget hides the controls when absent (an older server). */
  feedbackEnabled: boolean;
  poweredBy: { show: boolean; label?: string; url?: string };
  /** Present only when the appearance allows persistent conversations (and never in the panel's Try view). */
  conversationPersistence?: { days: number };
  proactive: ProactiveConfig;
}

/** The languages of the appearance's bot (BOT-D14): the active ones, the default first. */
export interface ActiveLanguages {
  languages: readonly Language[];
  defaultLanguage: Language;
}

/** The stored values the public configuration is built from. */
export interface PublicSource extends ActiveLanguages {
  id: string;
  name: string;
  accent: string;
  theme: "light" | "dark" | "auto";
  position: "left" | "right";
  radius: "sm" | "md" | "lg";
  conversationPersistence: boolean;
  proactive: ProactiveConfig;
  texts: AppearanceTexts;
  poweredBy: { mode: PoweredByMode; name: string | null; url: string | null };
  /** Version of each image that exists, null for one that does not. */
  imageVersions: Record<ImageKind, number | null>;
  /** The hosts whose pictures the widget loads in an answer, of the appearance's bot (BOT-D15). */
  imageHosts: readonly string[];
  /** Whether the appearance's bot has response feedback enabled. */
  feedbackEnabled: boolean;
}

/** The most candidates read from a request, and the longest one taken (the length of a BCP 47 tag in practice). */
const MAX_CANDIDATES = 8;
const MAX_CANDIDATE_CHARS = 35;

/**
 * The active language that fits the request best (APP-D5). `requested` holds candidates separated by commas, in order
 * of preference (the widget sends `<html lang>` and then the browser's languages); a single value works the same. Only
 * the first 8 are read, and empty ones or ones over 35 characters are skipped. The first candidate that fits wins,
 * exactly or by its primary subtag, compared in lowercase and with `_` as `-`; if none fits, or the request is not a
 * string, the bot's default.
 */
export function fitLanguage(requested: unknown, { languages, defaultLanguage }: ActiveLanguages): Language {
  if (typeof requested !== "string") return defaultLanguage;
  const active = (code: string): code is Language => isVisitorLanguage(code) && languages.includes(code);
  for (const raw of requested.split(",", MAX_CANDIDATES)) {
    const candidate = raw.trim().toLowerCase().replaceAll("_", "-");
    if (candidate === "" || candidate.length > MAX_CANDIDATE_CHARS) continue;
    if (active(candidate)) return candidate;
    const primary = candidate.split("-")[0] ?? "";
    if (active(primary)) return primary;
  }
  return defaultLanguage;
}

/** Absolute URL of an image, versioned so a change busts every cache. */
export const imageUrl = (publicUrl: string, appearanceId: string, kind: ImageKind, version: number) =>
  `${publicUrl}/appearance-images/${appearanceId}/${kind}?v=${version}`;

/** What the widget shows while a language's launcher label, input placeholder or proactive message is empty: the editor offers them as hints. */
export function widgetDefaultsFor(language: string): { launcherLabel: string; inputPlaceholder: string; proactiveMessage: string } {
  const { launcherLabel, inputPlaceholder, proactiveMessage } = defaultTexts[isVisitorLanguage(language) ? language : "es"];
  return { launcherLabel, inputPlaceholder, proactiveMessage };
}

/**
 * The public configuration of an appearance. Pure: it picks fields one by one, so a column added
 * to the appearance never reaches the widget by accident (no prompt, model, ids or domains).
 * Empty optional strings are left out; the notice, the privacy layer, the launcher label and the
 * input placeholder fall back to the default text when empty.
 */
export function toPublicConfig(
  source: PublicSource,
  defaults: { name: string; url: string },
  requestedLanguage: unknown,
  publicUrl: string,
): AppearancePublicConfig {
  const language = fitLanguage(requestedLanguage, source);
  const fallback = defaultTexts[language];
  const t = textsOf(source.texts, language);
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
      launcherLabel: t.launcherLabel.trim() || fallback.launcherLabel,
      title: source.name,
      aiNotice: t.aiNotice.trim() || fallback.stored.aiNotice,
      privacyFirstLayer: t.privacy.trim() || fallback.stored.privacy,
      ...(t.privacyUrl === "" ? {} : { privacyUrl: t.privacyUrl }),
      ...(t.legalUrl === "" ? {} : { legalUrl: t.legalUrl }),
      welcome: t.welcome,
      inputPlaceholder: t.inputPlaceholder.trim() || fallback.inputPlaceholder,
      proactiveMessage: t.proactiveMessage.trim() || fallback.proactiveMessage,
      buttons: t.buttons.map(({ label, kind, value }) => ({ label, kind, value })),
    },
    imageHosts: [...source.imageHosts],
    feedbackEnabled: source.feedbackEnabled,
    ...(source.conversationPersistence ? { conversationPersistence: { days: CONVERSATION_PERSISTENCE_DAYS } } : {}),
    proactive: {
      enabled: source.proactive.enabled,
      trigger: source.proactive.trigger,
      delaySeconds: source.proactive.delaySeconds,
    },
    poweredBy:
      mode === "hide"
        ? { show: false }
        : mode === "override"
          ? { show: true, label: source.poweredBy.name ?? defaults.name, url: source.poweredBy.url ?? defaults.url }
          : { show: true, label: defaults.name, url: defaults.url },
  };
}
