import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { parseHexColor } from "@/ui/brand/accent";
import { themeFromCookies } from "@/ui/theme/theme";
import type { ResolvedTheme, ThemePreference } from "@/ui/theme/theme";

import { copy } from "./_copy";
import type { Lang } from "./_copy";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The instance default accent (tokens.css section 1). */
export const DEFAULT_ACCENT = "#0891b2";
const KEPT = ["lang", "theme", "accent", "view", "state", "tablet"] as const;

export type GalleryContext = {
  lang: Lang;
  t: (typeof copy)[Lang];
  theme: { preference: ThemePreference; resolved: ResolvedTheme };
  accent: string;
  param: (name: string) => string | undefined;
  /** This page (or `to`), keeping the gallery parameters, with `changes` applied. */
  href: (changes: Partial<Record<(typeof KEPT)[number], string | undefined>>, to?: string) => string;
};

/**
 * Gallery state from the URL and the theme cookies. `?theme=light|dark`
 * overrides the cookie (handy for headless screenshots), `?lang=es|en`,
 * `?accent=%23RRGGBB` (validated; anything else falls back to the default),
 * `?tablet=off` (today's tablet band, to compare with the proposal).
 */
export async function galleryContext(searchParams: SearchParams, path: string): Promise<GalleryContext> {
  // Defence in depth: the layout's notFound() does not stop page code from running.
  if (process.env.NODE_ENV === "production") notFound();
  const [params, store] = await Promise.all([searchParams, cookies()]);
  const param = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const forced = param("theme");
  const theme: GalleryContext["theme"] =
    forced === "light" || forced === "dark"
      ? { preference: forced, resolved: forced }
      : themeFromCookies((name) => store.get(name)?.value);
  const lang: Lang = param("lang") === "en" ? "en" : "es";
  const href: GalleryContext["href"] = (changes, to = path) => {
    const query = new URLSearchParams();
    for (const key of KEPT) {
      const value = key in changes ? changes[key] : param(key);
      if (value) query.set(key, value);
    }
    const qs = query.toString();
    return qs ? `${to}?${qs}` : to;
  };
  return { lang, t: copy[lang], theme, accent: parseHexColor(param("accent")) ?? DEFAULT_ACCENT, param, href };
}
